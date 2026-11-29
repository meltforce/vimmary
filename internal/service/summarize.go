package service

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

// summarizeRequest carries everything the generic summary tail needs. The
// caller has already produced a transcript by whatever route its source
// requires.
type summarizeRequest struct {
	userID     int
	video      *storage.Video
	transcript string
	title      string
	language   string
	level      string
	provider   string // empty selects the default provider
	// duration bounds the timestamps of the summary; 0 falls back to the
	// row's own value, which ProcessVideo has not read back yet.
	duration int
	// secondary marks a depth written beside the summary the row already
	// shows: it is stored for the reading view, and the row's summary,
	// metadata and embedding stay as they are.
	secondary bool
}

// summarizeAndStore generates the summary for an existing row at one depth
// and stores it. Unless the request is secondary, the summary also becomes
// the row's own: summary text, metadata and embedding are written and the row
// is marked completed. It is the part of the pipeline that does not depend on
// where the transcript came from, so ProcessVideo, Resummarize, ProcessEpisode
// and the reading view's length control all end here.
func (s *Service) summarizeAndStore(ctx context.Context, req summarizeRequest) (string, error) {
	summarizer, providerName, err := s.getSummarizer(ctx, req.provider)
	if err != nil {
		return "", fmt.Errorf("get summarizer: %w", err)
	}

	model := s.getModelForProvider(ctx, req.userID, providerName)
	customPrompt := s.getUserPrompt(ctx, req.userID, req.video.Source, req.level)

	duration := req.duration
	if duration == 0 {
		duration = req.video.DurationSeconds
	}

	sum, err := summarizer.Summarize(ctx, summary.Request{
		Source:          req.video.Source,
		Title:           req.title,
		Transcript:      req.transcript,
		Segments:        s.timedSegments(ctx, req.userID, req.video),
		DurationSeconds: duration,
		Level:           req.level,
		Language:        req.language,
		CustomPrompt:    customPrompt,
		Model:           model,
		// The existing vocabulary steers new tags onto old ones, so the tag
		// set converges instead of growing a near-synonym per video.
		ExistingTopics: s.existingTopics(ctx, req.userID),
	})
	if err != nil {
		return "", fmt.Errorf("generate summary: %w", err)
	}

	// Without a stored preference the provider's default answered; record
	// which model that was rather than an empty name.
	if model == "" {
		model = sum.Model
	}

	stored := storage.StoredSummary{
		Level:        req.level,
		Text:         sum.Text,
		Language:     req.language,
		Provider:     providerName,
		Model:        model,
		InputTokens:  sum.Usage.InputTokens,
		OutputTokens: sum.Usage.OutputTokens,
		WordCount:    summary.WordCount(sum.Text),
	}
	if sum.Structured != nil {
		content, err := json.Marshal(sum.Structured)
		if err != nil {
			return "", fmt.Errorf("marshal structured summary: %w", err)
		}
		stored.Content = content
	}

	var primary *storage.PrimarySummary
	if !req.secondary {
		embedding, err := s.embedder.Embed(ctx, req.title+"\n\n"+sum.Text)
		if err != nil {
			s.log.Warn("embedding generation failed, saving without embedding",
				"video_id", req.video.ID, "source", req.video.Source, "error", err)
		}
		metaJSON, err := json.Marshal(map[string]any{
			"topics":       sum.Topics,
			"key_points":   sum.KeyPoints,
			"action_items": sum.ActionItems,
		})
		if err != nil {
			return "", fmt.Errorf("marshal metadata: %w", err)
		}
		primary = &storage.PrimarySummary{
			Embedding:      embedding,
			EmbeddingModel: s.embedder.Model(),
			Metadata:       metaJSON,
		}
	}

	if err := s.db.SaveSummary(ctx, req.video.ID, stored, primary); err != nil {
		return "", fmt.Errorf("save summary: %w", err)
	}

	return sum.Text, nil
}

// timedSegments returns the row's transcript with timing for the prompt, or
// nil where none is stored (a podcast episode, a Voxtral transcript). A
// failure to read it costs the timestamps, not the summary.
func (s *Service) timedSegments(ctx context.Context, userID int, video *storage.Video) []summary.Segment {
	if video.Source != storage.SourceYouTube {
		return nil
	}
	raw, err := s.db.GetVideoSegments(ctx, userID, video.ID)
	if err != nil || len(raw) == 0 {
		return nil
	}
	var stored []storage.TranscriptSegment
	if err := json.Unmarshal(raw, &stored); err != nil {
		s.log.Warn("stored segments unreadable, summarizing without timestamps", "video_id", video.ID, "error", err)
		return nil
	}
	segments := make([]summary.Segment, len(stored))
	for i, seg := range stored {
		segments[i] = summary.Segment{Start: seg.Start, Text: seg.Text}
	}
	return segments
}
