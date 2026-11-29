package summary

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// ClaudeSummarizer uses the Anthropic API for summary generation.
type ClaudeSummarizer struct {
	apiKey  string
	baseURL string
	http    *http.Client
}

// NewClaudeSummarizer creates a Claude-based summarizer.
// If baseURL is empty, defaults to the Anthropic API.
// An optional httpClient can be provided (e.g. for Tailscale-internal requests); if nil, a default client is used.
func NewClaudeSummarizer(apiKey, baseURL string, httpClient *http.Client) *ClaudeSummarizer {
	if baseURL == "" {
		baseURL = "https://api.anthropic.com"
	}
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 5 * time.Minute}
	}
	return &ClaudeSummarizer{
		apiKey:  apiKey,
		baseURL: baseURL,
		http:    httpClient,
	}
}

func (c *ClaudeSummarizer) Summarize(ctx context.Context, req Request) (*Summary, error) {
	prompt := req.prompt()

	text, usage, err := c.complete(ctx, req.Model, prompt, claudeMaxTokens(req.Level))
	if err != nil {
		return nil, err
	}

	sum, err := parseSummaryJSON(text, req.DurationSeconds)
	if err != nil {
		return nil, err
	}
	sum.Usage = *usage
	sum.Model = req.Model
	if sum.Model == "" {
		sum.Model = DefaultClaudeModel
	}
	return sum, nil
}

// Complete sends one free-form prompt and returns the raw text answer. The
// budget is raised by the thinking headroom, because the caller sized it for
// the answer alone.
func (c *ClaudeSummarizer) Complete(ctx context.Context, prompt string, maxTokens int) (string, error) {
	text, _, err := c.complete(ctx, "", prompt, maxTokens+claudeThinkingHeadroom)
	return text, err
}

// DefaultClaudeModel is used when neither the request nor the settings name a
// model.
const DefaultClaudeModel = "claude-sonnet-5-5"

// fallbackModels are the models that accept the server-side refusal fallback.
// Sending `fallbacks` to any other model is a 400, so the field is added only
// for these.
var fallbackModels = map[string]bool{
	"claude-sonnet-5-5": true,
	"claude-opus-5-5":   true,
	"claude-opus-5":     true,
	"claude-fable-5-1":  true,
}

// ErrRefused reports a response the API's safety classifiers declined.
var ErrRefused = errors.New("claude declined the request")

func (c *ClaudeSummarizer) complete(ctx context.Context, model, prompt string, maxTokens int) (string, *Usage, error) {
	if model == "" {
		model = DefaultClaudeModel
	}

	body := map[string]any{
		"model":      model,
		"max_tokens": maxTokens,
		"messages": []map[string]string{
			{"role": "user", "content": prompt},
		},
	}
	// Security talks are part of the library, and the cyber classifier can
	// decline one. With the fallback the API re-serves a declined request on
	// a model that accepts it, inside the same call, instead of the summary
	// failing.
	if fallbackModels[model] {
		body["fallbacks"] = "default"
	}

	jsonBody, err := json.Marshal(body)
	if err != nil {
		return "", nil, fmt.Errorf("marshal request: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, "POST", c.baseURL+"/v1/messages", bytes.NewReader(jsonBody))
	if err != nil {
		return "", nil, fmt.Errorf("create request: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("x-api-key", c.apiKey)
	httpReq.Header.Set("anthropic-version", "2023-06-01")
	if fallbackModels[model] {
		httpReq.Header.Set("anthropic-beta", "server-side-fallback-2026-07-01")
	}

	resp, err := c.http.Do(httpReq)
	if err != nil {
		return "", nil, fmt.Errorf("claude API request: %w", err)
	}
	defer resp.Body.Close() //nolint:errcheck

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", nil, fmt.Errorf("read response: %w", err)
	}

	if resp.StatusCode != http.StatusOK {
		return "", nil, fmt.Errorf("claude API error %d: %s", resp.StatusCode, string(respBody))
	}

	var result struct {
		StopReason  string `json:"stop_reason"`
		StopDetails *struct {
			Category    string `json:"category"`
			Explanation string `json:"explanation"`
		} `json:"stop_details"`
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Usage struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(respBody, &result); err != nil {
		return "", nil, fmt.Errorf("parse response: %w", err)
	}

	switch result.StopReason {
	case "refusal":
		if result.StopDetails != nil {
			return "", nil, fmt.Errorf("%w (category %q): %s", ErrRefused,
				result.StopDetails.Category, result.StopDetails.Explanation)
		}
		return "", nil, ErrRefused
	case "max_tokens":
		return "", nil, fmt.Errorf("%w: %d tokens", errTruncatedJSON, maxTokens)
	}

	// The answer is the text blocks only. Models that think — every Claude 5.5
	// model does by default — put a thinking block first, whose text is empty
	// unless a summary of the reasoning was requested. Reading content[0]
	// stored that empty string as a completed summary.
	var text strings.Builder
	for _, b := range result.Content {
		if b.Type == "text" {
			text.WriteString(b.Text)
		}
	}
	if text.Len() == 0 {
		return "", nil, fmt.Errorf("empty response from Claude (stop_reason %q)", result.StopReason)
	}

	return text.String(), &Usage{
		InputTokens:  result.Usage.InputTokens,
		OutputTokens: result.Usage.OutputTokens,
	}, nil
}

// maxOutputTokens is the output budget per depth. A deep summary of a
// multi-hour episode retells every chapter in paragraphs and lists its
// references; a short one is a few sentences and a table of contents. The
// JSON structure and a language denser in tokens than English both count
// against the budget, so each has room to spare: an answer that hits it is an
// error, not a shorter summary.
func maxOutputTokens(level string) int {
	switch level {
	case LevelDeep:
		return 16000
	case LevelShort:
		return 3000
	}
	return 6000
}

// claudeThinkingHeadroom is added to the answer budget for Claude. Thinking
// tokens count against max_tokens, and the 5.5 models think adaptively by
// default: on 2026-11-06 claude-sonnet-5-5 hit 4096 on a medium summary of a
// 62-minute German podcast and finished with 8192. Only generated tokens are
// billed, so the headroom costs nothing when it is not used.
const claudeThinkingHeadroom = 12000

func claudeMaxTokens(level string) int {
	return maxOutputTokens(level) + claudeThinkingHeadroom
}

// truncateTranscript limits transcript length to avoid token limits.
// Claude supports ~200k tokens, so we allow generous transcripts.
func truncateTranscript(transcript string) string {
	const maxChars = 500_000
	if len(transcript) > maxChars {
		return transcript[:maxChars] + "\n\n[Transcript truncated]"
	}
	return transcript
}

// errTruncatedJSON reports a response whose JSON object never closed, which is
// what hitting the output token limit looks like.
var errTruncatedJSON = errors.New("model response ended inside the JSON object (output token limit reached)")

// parseSummaryJSON reads a model answer. It accepts the structured format of
// the built-in prompts and the older {"text": ...} format a custom prompt may
// still ask for; an answer with no JSON at all is taken as prose. duration
// bounds the timestamps (0 is unknown).
func parseSummaryJSON(text string, duration int) (*Summary, error) {
	// Try to extract JSON from the response (may be wrapped in markdown code blocks)
	cleaned := text
	start := findJSONStart(cleaned)
	if start >= 0 {
		cleaned = cleaned[start:]
	}
	end := findJSONEnd(cleaned)
	if end >= 0 {
		cleaned = cleaned[:end+1]
	} else if start >= 0 {
		// The object opened but never closed. Falling through to the raw-text
		// path here would store a cut-off summary as if it were complete, so
		// the caller has to see this as a failure.
		return nil, errTruncatedJSON
	}

	var raw struct {
		Text        string            `json:"text"`
		InShort     string            `json:"in_short"`
		KeyPoints   []json.RawMessage `json:"key_points"`
		Chapters    []rawChapter      `json:"chapters"`
		Topics      []string          `json:"topics"`
		ActionItems []string          `json:"action_items"`
		People      []Person          `json:"people"`
		Disagree    []rawDisagreement `json:"disagreements"`
		References  []Reference       `json:"references"`
	}
	if err := json.Unmarshal([]byte(cleaned), &raw); err != nil {
		// No JSON at all — treat the whole response as the summary text.
		return &Summary{
			Text:        text,
			Topics:      []string{},
			KeyPoints:   []string{},
			ActionItems: []string{},
		}, nil
	}

	sum := &Summary{
		Text:        raw.Text,
		Topics:      nonNil(raw.Topics),
		KeyPoints:   []string{},
		ActionItems: nonNil(raw.ActionItems),
	}

	points := make([]KeyPoint, 0, len(raw.KeyPoints))
	for _, kp := range raw.KeyPoints {
		// The older format lists key points as plain strings.
		var plain string
		if json.Unmarshal(kp, &plain) == nil {
			if plain = strings.TrimSpace(plain); plain != "" {
				sum.KeyPoints = append(sum.KeyPoints, plain)
			}
			continue
		}
		var p struct {
			Claim     string          `json:"claim"`
			Detail    string          `json:"detail"`
			Timestamp json.RawMessage `json:"timestamp"`
		}
		if json.Unmarshal(kp, &p) != nil || strings.TrimSpace(p.Claim) == "" {
			continue
		}
		point := KeyPoint{
			Claim:     strings.TrimSpace(p.Claim),
			Detail:    strings.TrimSpace(p.Detail),
			Timestamp: parseTimestamp(p.Timestamp, duration),
		}
		points = append(points, point)
		sum.KeyPoints = append(sum.KeyPoints, strings.TrimSpace(point.Claim+" "+point.Detail))
	}

	if strings.TrimSpace(raw.InShort) == "" {
		// The older format, or an answer that kept none of the new one.
		if strings.TrimSpace(raw.Text) == "" {
			return nil, errors.New("model response has neither in_short nor text")
		}
		return sum, nil
	}

	st := &Structured{
		InShort:     strings.TrimSpace(raw.InShort),
		KeyPoints:   points,
		Chapters:    make([]Chapter, 0, len(raw.Chapters)),
		ActionItems: sum.ActionItems,
	}
	for _, p := range raw.People {
		if name := strings.TrimSpace(p.Name); name != "" {
			st.People = append(st.People, Person{Name: name, Role: strings.TrimSpace(p.Role)})
		}
	}
	for _, d := range raw.Disagree {
		// A disagreement needs its question and two sides; anything less is
		// one person's opinion, which the chapters already carry.
		dis := Disagreement{Question: strings.TrimSpace(d.Question)}
		for _, p := range d.Positions {
			if strings.TrimSpace(p.Speaker) == "" || strings.TrimSpace(p.Position) == "" {
				continue
			}
			dis.Positions = append(dis.Positions, Position{
				Speaker:   strings.TrimSpace(p.Speaker),
				Position:  strings.TrimSpace(p.Position),
				Timestamp: parseTimestamp(p.Timestamp, duration),
			})
		}
		if dis.Question != "" && len(dis.Positions) >= 2 {
			st.Disagreements = append(st.Disagreements, dis)
		}
	}
	for _, r := range raw.References {
		if text := strings.TrimSpace(r.Text); text != "" {
			st.References = append(st.References, Reference{Text: text, Kind: strings.ToLower(strings.TrimSpace(r.Kind))})
		}
	}
	for _, c := range raw.Chapters {
		if strings.TrimSpace(c.Title) == "" {
			continue
		}
		st.Chapters = append(st.Chapters, Chapter{
			Title:     strings.TrimSpace(c.Title),
			Timestamp: parseTimestamp(c.Timestamp, duration),
			Summary:   strings.TrimSpace(c.Summary),
		})
	}
	sum.Structured = st
	sum.Text = st.Markdown()
	return sum, nil
}

type rawDisagreement struct {
	Question  string `json:"question"`
	Positions []struct {
		Speaker   string          `json:"speaker"`
		Position  string          `json:"position"`
		Timestamp json.RawMessage `json:"timestamp"`
	} `json:"positions"`
}

type rawChapter struct {
	Title     string          `json:"title"`
	Timestamp json.RawMessage `json:"timestamp"`
	Summary   string          `json:"summary"`
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// parseTimestamp reads a timestamp as the model wrote it: "m:ss", "h:mm:ss",
// either in brackets, a number of seconds, or null. Anything else, a negative
// value and a time past the end of the source yield nil — a missing timestamp
// is shown as none, a wrong one would send the reader to the wrong place.
func parseTimestamp(raw json.RawMessage, duration int) *int {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	seconds := -1
	var n float64
	var str string
	switch {
	case json.Unmarshal(raw, &n) == nil:
		seconds = int(n)
	case json.Unmarshal(raw, &str) == nil:
		str = strings.Trim(strings.TrimSpace(str), "[]")
		parts := strings.Split(str, ":")
		if len(parts) < 2 || len(parts) > 3 {
			return nil
		}
		seconds = 0
		for _, part := range parts {
			v, err := strconv.Atoi(strings.TrimSpace(part))
			if err != nil || v < 0 {
				return nil
			}
			seconds = seconds*60 + v
		}
	}
	if seconds < 0 || (duration > 0 && seconds > duration) {
		return nil
	}
	return &seconds
}

func findJSONStart(s string) int {
	for i, c := range s {
		if c == '{' {
			return i
		}
	}
	return -1
}

func findJSONEnd(s string) int {
	depth := 0
	for i, c := range s {
		switch c {
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return -1
}
