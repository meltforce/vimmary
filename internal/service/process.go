package service

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/karakeep"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/youtube"
)

var (
	mdHeaderRe = regexp.MustCompile(`(?m)^#{1,6}\s+`)
	mdBoldRe   = regexp.MustCompile(`\*\*(.+?)\*\*`)
	mdItalicRe = regexp.MustCompile(`\*(.+?)\*`)
	mdLinkRe   = regexp.MustCompile(`\[(.+?)\]\(.+?\)`)
	mdBulletRe = regexp.MustCompile(`(?m)^[\t ]*[-*]\s+`)
)

// stripMarkdown converts markdown text to plain text for Karakeep notes.
func stripMarkdown(s string) string {
	s = mdHeaderRe.ReplaceAllString(s, "")
	s = mdBoldRe.ReplaceAllString(s, "$1")
	s = mdItalicRe.ReplaceAllString(s, "$1")
	s = mdLinkRe.ReplaceAllString(s, "$1")
	s = mdBulletRe.ReplaceAllString(s, "- ")
	s = strings.ReplaceAll(s, "`", "")
	return strings.TrimSpace(s)
}

// ProcessVideoAsync enqueues a video for background processing.
// All jobs go through a single rate-limited worker to avoid YouTube 429s.
func (s *Service) ProcessVideoAsync(userID int, youtubeID, bookmarkID string) {
	select {
	case s.queue <- processJob{userID: userID, youtubeID: youtubeID, bookmarkID: bookmarkID}:
	default:
		s.log.Warn("processing queue full, dropping job", "youtube_id", youtubeID)
	}
}

// transcribeWithVoxtral extracts audio and transcribes via Mistral API.
func (s *Service) transcribeWithVoxtral(ctx context.Context, youtubeID string) (string, error) {
	if s.transcriber == nil {
		return "", fmt.Errorf("no transcriber configured")
	}

	s.log.Info("extracting audio for Voxtral transcription", "youtube_id", youtubeID)
	audioPath, cleanup, err := youtube.ExtractAudio(ctx, youtubeID)
	if err != nil {
		return "", fmt.Errorf("extract audio: %w", err)
	}
	defer cleanup()

	s.log.Info("transcribing audio with Voxtral", "youtube_id", youtubeID, "audio_path", audioPath)
	text, err := s.transcriber.Transcribe(ctx, audioPath)
	if err != nil {
		return "", fmt.Errorf("voxtral transcribe: %w", err)
	}

	return text, nil
}

// adoptShared copies a finished row for the same content onto this user's row
// and reports whether one existed. The Karakeep writeback still runs: the note
// and the tag belong to this user's bookmark, which the other user's ingest
// never touched.
func (s *Service) adoptShared(ctx context.Context, userID int, id uuid.UUID, bookmarkID string) (bool, error) {
	adopted, err := s.db.AdoptSharedContent(ctx, id)
	if err != nil || !adopted {
		return false, err
	}
	if bookmarkID == "" {
		return true, nil
	}
	video, err := s.db.GetVideo(ctx, userID, id)
	if err != nil {
		// The copy landed; only the writeback's inputs are missing.
		s.log.Warn("adopted row unreadable, skipping Karakeep writeback", "video_id", id, "error", err)
		return true, nil
	}
	go func() {
		time.Sleep(30 * time.Second)
		s.writeBackToKarakeep(context.Background(), userID, bookmarkID, id, video.Title, video.Summary)
	}()
	return true, nil
}

// ProcessVideo fetches transcript, generates summary, creates embedding, stores in DB,
// and writes back to Karakeep. If forceVoxtral is true, it skips InnerTube captions and
// goes straight to audio extraction + Voxtral transcription.
func (s *Service) ProcessVideo(ctx context.Context, userID int, youtubeID, bookmarkID string, forceVoxtral ...bool) error {
	s.log.Info("processing video", "youtube_id", youtubeID, "bookmark_id", bookmarkID)

	// Check if already processed
	existing, err := s.db.GetByYouTubeID(ctx, userID, youtubeID)
	if err == nil && existing.Status == "completed" {
		// Video exists — update bookmark ID if webhook provides one, then do writeback
		if bookmarkID != "" && existing.KarakeepBookmarkID != bookmarkID {
			if err := s.db.UpdateBookmarkID(ctx, existing.ID, bookmarkID); err != nil {
				s.log.Warn("failed to update bookmark ID", "video_id", existing.ID, "error", err)
			}
			go func() {
				time.Sleep(30 * time.Second)
				s.writeBackToKarakeep(context.Background(), userID, bookmarkID, existing.ID, existing.Title, existing.Summary)
			}()
		}
		s.log.Info("video already processed", "youtube_id", youtubeID)
		return nil
	}

	// Create or update video record
	var video *storage.Video
	if existing != nil {
		video = existing
	} else {
		video = &storage.Video{
			ID:                 uuid.New(),
			UserID:             userID,
			KarakeepBookmarkID: bookmarkID,
			YouTubeID:          youtubeID,
			// Derived from the ID, not fetched — InnerTube's metadata carries
			// no thumbnail. The podcast path fills the same column from the
			// feed's image_url.
			ThumbnailURL: youtube.ThumbnailURL(youtubeID),
			DetailLevel:  s.summaryCfg.DefaultLevel,
			Status:       "pending",
		}
		if err := s.db.InsertVideo(ctx, video); err != nil {
			return fmt.Errorf("insert video: %w", err)
		}
	}

	// Another user may already have this video finished. Its transcript,
	// summary and embedding belong to the video rather than to them, so adopt
	// the row instead of fetching and summarizing a second time.
	if adopted, err := s.adoptShared(ctx, userID, video.ID, bookmarkID); err != nil {
		s.log.Warn("shared content adoption failed, processing normally",
			"youtube_id", youtubeID, "error", err)
	} else if adopted {
		s.log.Info("video adopted from an existing summary", "youtube_id", youtubeID)
		return nil
	}

	// Update status to processing
	if err := s.db.UpdateVideoStatus(ctx, video.ID, "processing", ""); err != nil {
		return fmt.Errorf("update status: %w", err)
	}

	// Fetch metadata
	meta, err := s.yt.FetchMetadata(ctx, youtubeID)
	if err != nil {
		s.log.Warn("metadata fetch failed, continuing", "youtube_id", youtubeID, "error", err)
	}

	// Persist metadata early so it's available even if transcript fetch fails
	if meta != nil {
		if err := s.db.UpdateVideoMetadata(ctx, video.ID, meta.Title, meta.Channel, meta.Language, meta.DurationSeconds); err != nil {
			s.log.Warn("failed to save metadata early", "error", err)
		}
	}

	// Fetch transcript
	useVoxtral := len(forceVoxtral) > 0 && forceVoxtral[0]
	var transcriptText, transcriptSource, transcriptLang string
	var transcriptSegments json.RawMessage

	if useVoxtral {
		// Skip InnerTube, go straight to Voxtral
		text, err := s.transcribeWithVoxtral(ctx, youtubeID)
		if err != nil {
			errMsg := fmt.Sprintf("voxtral transcription failed: %v", err)
			_ = s.db.UpdateVideoStatus(ctx, video.ID, "no_captions", errMsg)
			return fmt.Errorf("voxtral transcription failed: %w", err)
		}
		transcriptText = text
		transcriptSource = "voxtral"
	} else {
		spokenLang := ""
		if meta != nil {
			spokenLang = meta.Language
		}
		transcript, err := s.yt.FetchTranscript(ctx, youtubeID, spokenLang)
		if err != nil {
			// Check if this is a no-captions error
			if isNoCaptionsError(err) {
				s.log.Info("no captions available, trying Voxtral audio transcription", "youtube_id", youtubeID)
				text, voxtralErr := s.transcribeWithVoxtral(ctx, youtubeID)
				if voxtralErr != nil {
					errMsg := fmt.Sprintf("no captions available, voxtral fallback failed: %v", voxtralErr)
					_ = s.db.UpdateVideoStatus(ctx, video.ID, "no_captions", errMsg)
					return fmt.Errorf("no captions available, voxtral fallback failed: %w", voxtralErr)
				}
				transcriptText = text
				transcriptSource = "voxtral"
			} else {
				errMsg := fmt.Sprintf("transcript fetch failed: %v", err)
				_ = s.db.UpdateVideoStatus(ctx, video.ID, "failed", errMsg)
				return fmt.Errorf("transcript fetch failed: %w", err)
			}
		} else {
			transcriptText = transcript.Text
			transcriptSource = transcript.Source
			transcriptLang = transcript.Language
			transcriptSegments = toSegmentsJSON(transcript.Lines)
		}
	}

	// Update video with transcript and metadata
	title := ""
	channel := ""
	language := transcriptLang
	duration := 0
	if meta != nil {
		title = meta.Title
		channel = meta.Channel
		duration = meta.DurationSeconds
		if meta.Language != "" {
			language = meta.Language
		}
	}
	_ = transcriptSource // available for future use

	// transcriptSegments stays nil on the Voxtral paths — the API returns plain
	// text only — which leaves the column NULL so a later player open may still
	// try InnerTube once.
	if err := s.db.UpdateVideoTranscript(ctx, video.ID, transcriptText, title, channel, language, duration, transcriptSegments); err != nil {
		return fmt.Errorf("update transcript: %w", err)
	}

	// Generate summary, embedding and metadata — the source-independent tail.
	summaryText, err := s.summarizeAndStore(ctx, summarizeRequest{
		userID:     userID,
		video:      video,
		transcript: transcriptText,
		title:      title,
		language:   language,
		level:      video.DetailLevel,
		duration:   duration,
	})
	if err != nil {
		errMsg := fmt.Sprintf("summary generation failed: %v", err)
		_ = s.db.UpdateVideoStatus(ctx, video.ID, "failed", errMsg)
		return err
	}

	s.log.Info("video processed successfully", "youtube_id", youtubeID, "title", title)

	// Write back to Karakeep after a delay so Karakeep's crawler finishes first.
	// The crawler runs on new bookmarks and can overwrite the note we set.
	if bookmarkID != "" {
		go func() {
			time.Sleep(30 * time.Second)
			s.writeBackToKarakeep(context.Background(), userID, bookmarkID, video.ID, title, summaryText)
		}()
	}

	return nil
}

// BackfillMetadata fetches and saves metadata for videos that have an empty title.
func (s *Service) BackfillMetadata(ctx context.Context, userID int) (int, error) {
	videos, err := s.db.ListVideosWithoutMetadata(ctx, userID)
	if err != nil {
		return 0, fmt.Errorf("list videos without metadata: %w", err)
	}

	updated := 0
	for _, v := range videos {
		meta, err := s.yt.FetchMetadata(ctx, v.YouTubeID)
		if err != nil {
			s.log.Warn("backfill metadata fetch failed", "youtube_id", v.YouTubeID, "error", err)
			continue
		}
		if err := s.db.UpdateVideoMetadata(ctx, v.ID, meta.Title, meta.Channel, meta.Language, meta.DurationSeconds); err != nil {
			s.log.Warn("backfill metadata save failed", "youtube_id", v.YouTubeID, "error", err)
			continue
		}
		updated++
		s.log.Info("backfilled metadata", "youtube_id", v.YouTubeID, "title", meta.Title)
	}

	return updated, nil
}

func (s *Service) writeBackToKarakeep(ctx context.Context, userID int, bookmarkID string, videoID uuid.UUID, title, summaryText string) {
	if s.karakeepBaseURL == "" {
		return
	}

	apiKey, err := s.db.GetKarakeepAPIKey(ctx, userID)
	if err != nil || apiKey == "" {
		s.log.Debug("no karakeep API key for user, skipping writeback", "user_id", userID)
		return
	}

	client := karakeep.NewClient(s.karakeepBaseURL, apiKey)

	plain := stripMarkdown(summaryText)
	var note string
	if s.externalURL != "" {
		note = s.externalURL + "/video/" + videoID.String() + "\n\n"
	}
	if title != "" {
		note += title + "\n\n"
	}
	note += plain

	if err := client.UpdateNote(ctx, bookmarkID, note); err != nil {
		s.log.Warn("karakeep note update failed", "bookmark_id", bookmarkID, "error", err)
	}

	if err := client.AddTag(ctx, bookmarkID, "video-summarized"); err != nil {
		s.log.Warn("karakeep tag update failed", "bookmark_id", bookmarkID, "error", err)
	}

	s.log.Info("karakeep writeback complete", "bookmark_id", bookmarkID, "video_id", videoID)
}
