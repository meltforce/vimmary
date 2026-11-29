package summary

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// The three depths a summary is written at. The stored key of the long depth
// is "deep", which is what it was called before there were three.
const (
	LevelShort  = "short"
	LevelMedium = "medium"
	LevelDeep   = "deep"
)

// Levels lists the depths from shortest to longest.
var Levels = []string{LevelShort, LevelMedium, LevelDeep}

// ValidLevel reports whether level names a depth.
func ValidLevel(level string) bool {
	return level == LevelShort || level == LevelMedium || level == LevelDeep
}

// Usage tracks token consumption for a summarization call.
type Usage struct {
	InputTokens  int `json:"input_tokens"`
	OutputTokens int `json:"output_tokens"`
}

// KeyPoint is one claim of a structured summary with the sentence that
// supports it. Timestamp is seconds into the source, nil where the transcript
// carried no timing.
type KeyPoint struct {
	Claim     string `json:"claim"`
	Detail    string `json:"detail"`
	Timestamp *int   `json:"timestamp"`
}

// Chapter is one subject of the source in running order. Summary is empty at
// the short depth, which lists the chapters without retelling them.
type Chapter struct {
	Title     string `json:"title"`
	Timestamp *int   `json:"timestamp"`
	Summary   string `json:"summary"`
}

// Person is someone who speaks in a conversation, with what they are there
// as: "Host", "Guest · sleep researcher".
type Person struct {
	Name string `json:"name"`
	Role string `json:"role"`
}

// Position is what one speaker holds on a question the conversation left
// open.
type Position struct {
	Speaker   string `json:"speaker"`
	Position  string `json:"position"`
	Timestamp *int   `json:"timestamp"`
}

// Disagreement is a question on which the speakers did not come to agree,
// with each side as that speaker put it.
type Disagreement struct {
	Question  string     `json:"question"`
	Positions []Position `json:"positions"`
}

// Reference is something the conversation mentioned: a person, book, paper,
// tool, company or link. Kind is one lowercase word and may be empty.
type Reference struct {
	Text string `json:"text"`
	Kind string `json:"kind,omitempty"`
}

// UnmarshalJSON also reads a reference stored as a plain string, which is
// what summaries written before references had a kind carry.
func (r *Reference) UnmarshalJSON(data []byte) error {
	var plain string
	if err := json.Unmarshal(data, &plain); err == nil {
		*r = Reference{Text: plain}
		return nil
	}
	type alias Reference
	var obj alias
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	*r = Reference(obj)
	return nil
}

// Structured is a summary in the format the reading view lays out: what the
// source says in two or three sentences, the claims with their timestamps, and
// the source chapter by chapter. People, Disagreements and References are
// what a conversation adds; a video summary leaves them empty.
type Structured struct {
	InShort       string         `json:"in_short"`
	KeyPoints     []KeyPoint     `json:"key_points"`
	Chapters      []Chapter      `json:"chapters"`
	ActionItems   []string       `json:"action_items"`
	People        []Person       `json:"people,omitempty"`
	Disagreements []Disagreement `json:"disagreements,omitempty"`
	References    []Reference    `json:"references,omitempty"`
}

// Summary holds the generated summary and extracted metadata.
type Summary struct {
	// Text is the summary as markdown: rendered from Structured, or the
	// model's own prose where a custom prompt asked for the older format.
	Text string `json:"text"`
	// Structured is nil for a prose summary.
	Structured  *Structured `json:"structured,omitempty"`
	Topics      []string    `json:"topics"`
	KeyPoints   []string    `json:"key_points"`
	ActionItems []string    `json:"action_items"`
	Usage       Usage       `json:"usage"`
	// Model is the model that answered, including the provider default when
	// the request named none.
	Model string `json:"model,omitempty"`
}

// Segment is one timed transcript line.
type Segment struct {
	Start float64
	Text  string
}

// Request is one summarization call.
type Request struct {
	// Source is "youtube" or "podcast" and selects the built-in prompt.
	Source string
	Title  string
	// Transcript is the full text; the summarizer truncates it if needed.
	Transcript string
	// Segments is the same transcript with timing, where the source has it.
	// With segments the model sees time markers and can attach timestamps;
	// without them every timestamp comes back null.
	Segments []Segment
	// DurationSeconds bounds the timestamps the model returns; 0 is unknown.
	DurationSeconds int
	// Level is "short", "medium" or "deep" and also drives the output token
	// budget.
	Level    string
	Language string
	// CustomPrompt overrides the built-in prompt when non-empty.
	CustomPrompt string
	// Model is empty to use the provider default.
	Model string
	// ExistingTopics are the library's current topic tags; the prompt asks
	// the model to reuse them where they fit, so the tag set converges
	// instead of growing a new near-synonym per video.
	ExistingTopics []string
}

// Summarizer generates summaries from transcripts.
type Summarizer interface {
	Summarize(ctx context.Context, req Request) (*Summary, error)
	// Complete sends one free-form prompt and returns the raw text answer.
	// It exists for maintenance calls (topic consolidation) that need the
	// configured provider without the summary JSON contract.
	Complete(ctx context.Context, prompt string, maxTokens int) (string, error)
}

// prompt builds the full prompt of a request.
func (r Request) prompt() string {
	template := promptFor(r.Source, r.Level)
	if r.CustomPrompt != "" {
		template = r.CustomPrompt
	}
	return WithTopicReuseHint(
		BuildPrompt(template, r.Title, r.Language, truncateTranscript(r.transcriptText())),
		r.ExistingTopics)
}

// markerEvery is the spacing of the time markers in a timed transcript. Every
// caption line would double the prompt; thirty seconds is as close as a
// reader needs to land.
const markerEvery = 30.0

// transcriptText is the transcript as the model sees it: with a [m:ss] marker
// about every thirty seconds where segments exist, plain otherwise.
func (r Request) transcriptText() string {
	if len(r.Segments) == 0 {
		return r.Transcript
	}
	var b strings.Builder
	next := 0.0
	for i, seg := range r.Segments {
		if i == 0 || seg.Start >= next {
			if i > 0 {
				b.WriteString("\n")
			}
			fmt.Fprintf(&b, "[%s] ", FormatTimestamp(int(seg.Start)))
			next = seg.Start + markerEvery
		} else {
			b.WriteString(" ")
		}
		b.WriteString(strings.TrimSpace(seg.Text))
	}
	return b.String()
}

// FormatTimestamp renders seconds as m:ss, or h:mm:ss from one hour on.
func FormatTimestamp(seconds int) string {
	if seconds < 0 {
		seconds = 0
	}
	h, m, s := seconds/3600, seconds%3600/60, seconds%60
	if h > 0 {
		return fmt.Sprintf("%d:%02d:%02d", h, m, s)
	}
	return fmt.Sprintf("%d:%02d", m, s)
}

// Markdown renders a structured summary as one markdown text. It is what the
// summary column, the Karakeep note, the Atom feed, keyword search and the
// embedding read.
func (s *Structured) Markdown() string {
	var b strings.Builder
	b.WriteString(strings.TrimSpace(s.InShort))
	stamp := func(t *int) string {
		if t == nil {
			return ""
		}
		return " (" + FormatTimestamp(*t) + ")"
	}
	if len(s.People) > 0 {
		b.WriteString("\n\n## In this conversation\n")
		for _, p := range s.People {
			if role := strings.TrimSpace(p.Role); role != "" {
				fmt.Fprintf(&b, "\n- **%s**, %s", strings.TrimSpace(p.Name), role)
			} else {
				fmt.Fprintf(&b, "\n- **%s**", strings.TrimSpace(p.Name))
			}
		}
	}
	if len(s.KeyPoints) > 0 {
		b.WriteString("\n\n## Key points\n")
		for _, k := range s.KeyPoints {
			fmt.Fprintf(&b, "\n- **%s** %s%s", strings.TrimSpace(k.Claim), strings.TrimSpace(k.Detail), stamp(k.Timestamp))
		}
	}
	if len(s.Disagreements) > 0 {
		b.WriteString("\n\n## Where they disagree")
		for _, d := range s.Disagreements {
			fmt.Fprintf(&b, "\n\n### %s\n", strings.TrimSpace(d.Question))
			for _, p := range d.Positions {
				fmt.Fprintf(&b, "\n- **%s:** %s%s", strings.TrimSpace(p.Speaker), strings.TrimSpace(p.Position), stamp(p.Timestamp))
			}
		}
	}
	retold := false
	for _, c := range s.Chapters {
		if strings.TrimSpace(c.Summary) != "" {
			retold = true
			break
		}
	}
	if retold {
		b.WriteString("\n\n## Chapter by chapter")
		for _, c := range s.Chapters {
			fmt.Fprintf(&b, "\n\n### %s%s\n\n%s", strings.TrimSpace(c.Title), stamp(c.Timestamp), strings.TrimSpace(c.Summary))
		}
	}
	if len(s.ActionItems) > 0 {
		b.WriteString("\n\n## Things to try\n")
		for _, a := range s.ActionItems {
			fmt.Fprintf(&b, "\n- %s", strings.TrimSpace(a))
		}
	}
	if len(s.References) > 0 {
		b.WriteString("\n\n## References\n")
		for _, r := range s.References {
			if r.Kind != "" {
				fmt.Fprintf(&b, "\n- %s (%s)", strings.TrimSpace(r.Text), r.Kind)
			} else {
				fmt.Fprintf(&b, "\n- %s", strings.TrimSpace(r.Text))
			}
		}
	}
	return b.String()
}

// WordCount counts the words of a text, which is what the read time is
// derived from.
func WordCount(text string) int {
	return len(strings.Fields(text))
}

// wordsPerMinute is a reading speed for expository text.
const wordsPerMinute = 230

// ReadMinutes is the read time of a text of that many words, at least one.
func ReadMinutes(words int) int {
	if words <= 0 {
		return 0
	}
	return max(1, (words+wordsPerMinute/2)/wordsPerMinute)
}
