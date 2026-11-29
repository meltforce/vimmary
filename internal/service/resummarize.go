package service

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/summary"
)

// ResummarizeAsync starts resummarization in a background goroutine.
func (s *Service) ResummarizeAsync(userID int, videoID uuid.UUID, level, language, provider string) error {
	ctx := context.Background()

	if _, ok := LevelForDepth(level); level != "" && !ok {
		return fmt.Errorf("%w: %q (short, medium or long)", ErrInvalidDepth, level)
	}

	// Validate video exists and has transcript before going async
	video, err := s.db.GetVideo(ctx, userID, videoID)
	if err != nil {
		return fmt.Errorf("get video: %w", err)
	}
	if video.Transcript == "" {
		return fmt.Errorf("no transcript available for video %s", video.YouTubeID)
	}

	// Set status to processing so the UI can track it
	if err := s.db.UpdateVideoStatus(ctx, videoID, "processing", ""); err != nil {
		return fmt.Errorf("update status: %w", err)
	}

	go func() {
		if err := s.Resummarize(context.Background(), userID, videoID, level, language, provider); err != nil {
			s.log.Error("resummarize failed", "video_id", videoID, "error", err)
			_ = s.db.UpdateVideoStatus(context.Background(), videoID, "failed", err.Error())
		}
	}()
	return nil
}

// Resummarize regenerates the summary of a video at one depth and makes it
// the row's own. It is the only call that rewrites a stored depth. level is a
// depth name ("short", "medium", "long") or the stored key "deep"; empty
// means deep.
func (s *Service) Resummarize(ctx context.Context, userID int, videoID uuid.UUID, level, language, provider string) error {
	if level == "" {
		level = summary.LevelDeep
	}
	level, ok := LevelForDepth(level)
	if !ok {
		return fmt.Errorf("%w: %q (short, medium or long)", ErrInvalidDepth, level)
	}

	video, err := s.db.GetVideo(ctx, userID, videoID)
	if err != nil {
		return fmt.Errorf("get video: %w", err)
	}

	if video.Transcript == "" {
		return fmt.Errorf("no transcript available for video %s", video.YouTubeID)
	}

	// Use override language if provided, otherwise keep video's detected language
	lang := video.Language
	if language != "" {
		lang = language
	}

	summaryText, err := s.summarizeAndStore(ctx, summarizeRequest{
		userID:     userID,
		video:      video,
		transcript: video.Transcript,
		title:      video.Title,
		language:   lang,
		level:      level,
		provider:   provider,
	})
	if err != nil {
		return err
	}

	s.log.Info("video resummarized", "video_id", videoID, "source", video.Source, "level", level)

	// Update Karakeep if applicable
	if video.KarakeepBookmarkID != "" {
		s.writeBackToKarakeep(ctx, userID, video.KarakeepBookmarkID, videoID, video.Title, summaryText)
	}

	return nil
}
