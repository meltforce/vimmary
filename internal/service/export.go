package service

import (
	"context"
	"encoding/json"
	"strings"
	"unicode"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/pdf"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

// SummaryPDF is one stored depth of a row as a PDF, and the file name a
// download offers for it. The depth is the one SummaryAtDepth serves, so the
// export is what the reading view shows at that depth; a depth not written
// yet is storage.ErrNotFound, never a model call.
func (s *Service) SummaryPDF(ctx context.Context, userID int, id uuid.UUID, depth string) (string, []byte, error) {
	video, view, err := s.summaryAtDepth(ctx, userID, id, depth)
	if err != nil {
		return "", nil, err
	}
	data, err := pdf.Render(pdfDocument(video, view))
	if err != nil {
		return "", nil, err
	}
	return pdfFileName(video.Title, view.Depth), data, nil
}

// rowMetadata is what a row's metadata column holds for its own summary.
type rowMetadata struct {
	Topics      []string `json:"topics"`
	KeyPoints   []string `json:"key_points"`
	ActionItems []string `json:"action_items"`
}

func pdfDocument(video *storage.Video, view *SummaryView) pdf.Document {
	var meta rowMetadata
	_ = json.Unmarshal(video.Metadata, &meta)

	doc := pdf.Document{
		Title:           video.Title,
		Channel:         video.Channel,
		Podcast:         video.Source == "podcast",
		Date:            video.CreatedAt,
		DurationSeconds: video.DurationSeconds,
		Topics:          meta.Topics,
		Depth:           view.Depth,
		ReadMinutes:     view.ReadMinutes,
		Language:        view.Language,
		Provider:        view.Provider,
		Model:           view.Model,
		GeneratedAt:     view.GeneratedAt,
	}
	if video.PublishedAt != nil && !video.PublishedAt.IsZero() {
		doc.Date = *video.PublishedAt
	}
	if doc.Title == "" {
		doc.Title = "Untitled"
	}
	if doc.Podcast {
		doc.URL = video.SourceURL
	} else if video.YouTubeID != "" {
		doc.URL = "https://www.youtube.com/watch?v=" + video.YouTubeID
		doc.SeekURL = doc.URL + "&t="
	}

	if view.Format == "structured" {
		doc.Structured = &summary.Structured{
			InShort:       view.InShort,
			KeyPoints:     view.KeyPoints,
			Chapters:      view.Chapters,
			ActionItems:   view.ActionItems,
			People:        view.People,
			Disagreements: view.Disagreements,
			References:    view.References,
		}
		return doc
	}
	doc.Prose = view.Text
	// The metadata's key points and action items belong to the row's own
	// summary, as in the reading view; another depth has none of its own.
	own, ok := LevelForDepth(video.DetailLevel)
	if !ok {
		own = summary.LevelMedium
	}
	if view.Depth == DepthName(own) {
		doc.LegacyKeyPoints = meta.KeyPoints
		doc.LegacyActionItems = meta.ActionItems
	}
	return doc
}

// pdfFileName is `<title> (Medium).pdf`, without the characters a file
// system or a Content-Disposition header refuses.
func pdfFileName(title, depth string) string {
	var b strings.Builder
	for _, r := range title {
		switch {
		case unicode.IsControl(r), strings.ContainsRune(`/\:*?"<>|`, r):
			b.WriteRune(' ')
		default:
			b.WriteRune(r)
		}
	}
	name := strings.Join(strings.Fields(b.String()), " ")
	if runes := []rune(name); len(runes) > 120 {
		name = strings.TrimSpace(string(runes[:120]))
	}
	name = strings.TrimRight(name, ". ")
	if name == "" {
		name = "Summary"
	}
	label := map[string]string{DepthShort: "Short", DepthMedium: "Medium", DepthLong: "Long"}[depth]
	if label == "" {
		return name + ".pdf"
	}
	return name + " (" + label + ").pdf"
}
