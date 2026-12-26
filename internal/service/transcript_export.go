package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
)

// transcriptParagraphSeconds is how long a paragraph of timed lines runs
// before it ends at the next sentence end. Caption lines are a few seconds
// each; a paragraph per line would bury the text under timestamps.
const (
	transcriptParagraphSeconds = 45
	transcriptParagraphMax     = 90
)

// TranscriptMarkdown is a row's full transcript as a Markdown file, and the
// file name a download offers for it. Timed caption lines become paragraphs
// headed by their start time, linked into the video; a transcript without
// them (podcasts, Voxtral) is the stored text as it is. It reads only what is
// stored: segments that were never fetched are not fetched for an export.
// A row without a transcript is storage.ErrNotFound.
func (s *Service) TranscriptMarkdown(ctx context.Context, userID int, id uuid.UUID) (string, string, error) {
	video, err := s.db.GetVideo(ctx, userID, id)
	if err != nil {
		return "", "", err
	}
	if strings.TrimSpace(video.Transcript) == "" {
		return "", "", storage.ErrNotFound
	}
	raw, err := s.db.GetVideoSegments(ctx, userID, id)
	if err != nil {
		return "", "", err
	}
	var segments []storage.TranscriptSegment
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &segments); err != nil {
			s.log.Warn("transcript segments unreadable, exporting plain text", "video_id", id, "error", err)
			segments = nil
		}
	}
	return exportFileName(video.Title, "Transcript", "md"), transcriptMarkdown(video, segments), nil
}

func transcriptMarkdown(video *storage.Video, segments []storage.TranscriptSegment) string {
	var b strings.Builder
	title := video.Title
	if title == "" {
		title = "Untitled"
	}
	fmt.Fprintf(&b, "# %s\n\n", title)

	var facts []string
	if video.Channel != "" {
		facts = append(facts, video.Channel)
	}
	if video.Source == storage.SourcePodcast {
		facts = append(facts, "Podcast")
	} else {
		facts = append(facts, "Video")
	}
	date := video.CreatedAt
	if video.PublishedAt != nil && !video.PublishedAt.IsZero() {
		date = *video.PublishedAt
	}
	if !date.IsZero() {
		facts = append(facts, date.Format("2006-01-02"))
	}
	if video.DurationSeconds > 0 {
		facts = append(facts, clock(float64(video.DurationSeconds)))
	}
	b.WriteString(strings.Join(facts, " · ") + "\n")

	url, seek := "", ""
	if video.Source == storage.SourcePodcast {
		url = video.SourceURL
	} else if video.YouTubeID != "" {
		url = "https://www.youtube.com/watch?v=" + video.YouTubeID
		seek = url + "&t="
	}
	if url != "" {
		fmt.Fprintf(&b, "\nSource: <%s>\n", url)
	}
	b.WriteString("\n## Transcript\n\n")

	paragraphs := timedParagraphs(segments)
	if len(paragraphs) == 0 {
		b.WriteString(strings.TrimSpace(video.Transcript) + "\n")
		return b.String()
	}
	for i, p := range paragraphs {
		if i > 0 {
			b.WriteString("\n")
		}
		stamp := clock(p.start)
		if seek != "" {
			stamp = fmt.Sprintf("[%s](%s%ds)", stamp, seek, int(p.start))
		}
		fmt.Fprintf(&b, "**%s** %s\n", stamp, p.text)
	}
	return b.String()
}

type timedParagraph struct {
	start float64
	text  string
}

// timedParagraphs joins caption lines into paragraphs: one ends at the first
// sentence end after transcriptParagraphSeconds, or at transcriptParagraphMax
// whatever the text, for captions without punctuation.
func timedParagraphs(segments []storage.TranscriptSegment) []timedParagraph {
	var out []timedParagraph
	var words []string
	start := 0.0
	flush := func() {
		if len(words) > 0 {
			out = append(out, timedParagraph{start: start, text: strings.Join(words, " ")})
		}
		words = nil
	}
	for _, seg := range segments {
		text := strings.Join(strings.Fields(seg.Text), " ")
		if text == "" {
			continue
		}
		if len(words) == 0 {
			start = seg.Start
		}
		words = append(words, text)
		elapsed := seg.Start + seg.Duration - start
		if (elapsed >= transcriptParagraphSeconds && endsSentence(text)) || elapsed >= transcriptParagraphMax {
			flush()
		}
	}
	flush()
	return out
}

func endsSentence(text string) bool {
	text = strings.TrimRightFunc(text, func(r rune) bool { return r == '"' || r == '\'' || r == ')' || r == '»' || r == '”' })
	return strings.HasSuffix(text, ".") || strings.HasSuffix(text, "?") || strings.HasSuffix(text, "!") || strings.HasSuffix(text, "…")
}

// clock is `m:ss` under an hour and `h:mm:ss` above, as the player shows it.
func clock(seconds float64) string {
	d := time.Duration(int(seconds)) * time.Second
	h, m, s := int(d.Hours()), int(d.Minutes())%60, int(d.Seconds())%60
	if h > 0 {
		return fmt.Sprintf("%d:%02d:%02d", h, m, s)
	}
	return fmt.Sprintf("%d:%02d", m, s)
}

// exportFileName is `<title> (<label>).<ext>`, without the characters a file
// system or a Content-Disposition header refuses.
func exportFileName(title, label, ext string) string {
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
		if label == "Transcript" {
			name = "Transcript"
			label = ""
		}
	}
	if label == "" {
		return name + "." + ext
	}
	return name + " (" + label + ")." + ext
}
