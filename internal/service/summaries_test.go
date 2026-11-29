package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

func TestLevelForDepth(t *testing.T) {
	for depth, want := range map[string]string{"short": "short", "medium": "medium", "long": "deep", "deep": "deep"} {
		got, ok := LevelForDepth(depth)
		if !ok || got != want {
			t.Errorf("LevelForDepth(%q) = %q, %v; want %q", depth, got, ok, want)
		}
	}
	for _, bad := range []string{"", "Long", "extra"} {
		if _, ok := LevelForDepth(bad); ok {
			t.Errorf("LevelForDepth(%q) accepted", bad)
		}
	}
	if DepthName("deep") != "long" || DepthName("short") != "short" {
		t.Error("DepthName maps deep to long and leaves the others")
	}
}

func structuredContent(t *testing.T) (json.RawMessage, string) {
	t.Helper()
	ts := 90
	st := summary.Structured{
		InShort:   "It says this.",
		KeyPoints: []summary.KeyPoint{{Claim: "A claim.", Detail: "A detail.", Timestamp: &ts}},
		Chapters:  []summary.Chapter{{Title: "First part", Timestamp: &ts, Summary: "What happens."}},
	}
	content, err := json.Marshal(st)
	if err != nil {
		t.Fatal(err)
	}
	return content, st.Markdown()
}

// A row summarized before the depth table existed has no stored depth; its
// summary column is served as prose at its own level.
func TestSummaryViews_RowWithoutStoredDepthIsProse(t *testing.T) {
	v := &storage.Video{Summary: "## Overview\n\nOld prose.", DetailLevel: "deep", SummaryModel: "m", Language: "de"}
	views := summaryViews(v, nil)
	if len(views) != 1 {
		t.Fatalf("views = %d, want 1", len(views))
	}
	got := views["deep"]
	if got == nil || got.Format != "prose" || got.Depth != "long" || got.Text != v.Summary || got.ReadMinutes != 1 {
		t.Errorf("view = %+v", got)
	}
}

func TestSummaryViews_StoredDepthThatMatchesTheRowIsStructured(t *testing.T) {
	content, text := structuredContent(t)
	v := &storage.Video{Summary: text, DetailLevel: "medium"}
	views := summaryViews(v, []storage.StoredSummary{
		{Level: "medium", Content: content, Text: text, WordCount: 12},
		{Level: "short", Text: "short prose", WordCount: 2},
	})
	m := views["medium"]
	if m == nil || m.Format != "structured" || m.InShort != "It says this." || len(m.KeyPoints) != 1 || len(m.Chapters) != 1 {
		t.Fatalf("medium = %+v", m)
	}
	if ts := m.KeyPoints[0].Timestamp; ts == nil || *ts != 90 {
		t.Errorf("timestamp = %v, want 90", ts)
	}
	if s := views["short"]; s == nil || s.Format != "prose" {
		t.Errorf("short = %+v, want a prose view of the stored text", s)
	}
}

// An image from before the depth table rewrites only the summary column. The
// column is what lists, feeds and search show, so it wins over a stored depth
// that no longer matches it.
func TestSummaryViews_RowWinsOverAStaleStoredDepth(t *testing.T) {
	content, text := structuredContent(t)
	v := &storage.Video{Summary: "Rewritten by the previous image.", DetailLevel: "medium"}
	views := summaryViews(v, []storage.StoredSummary{{Level: "medium", Content: content, Text: text}})
	if got := views["medium"]; got.Format != "prose" || got.Text != v.Summary {
		t.Errorf("view = %+v, want the row's text as prose", got)
	}
}

func TestSummaryViews_RowWithoutSummaryHasNone(t *testing.T) {
	if views := summaryViews(&storage.Video{DetailLevel: "medium", Status: "processing"}, nil); len(views) != 0 {
		t.Errorf("views = %v, want none", views)
	}
}

// countingSummarizer answers with a structured summary and counts its calls.
type countingSummarizer struct {
	mu      sync.Mutex
	calls   []summary.Request
	err     error
	release chan struct{} // when set, Summarize waits for it
}

func (c *countingSummarizer) Summarize(_ context.Context, req summary.Request) (*summary.Summary, error) {
	if c.release != nil {
		<-c.release
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls = append(c.calls, req)
	if c.err != nil {
		return nil, c.err
	}
	st := &summary.Structured{
		InShort:   "The " + req.Level + " summary.",
		KeyPoints: []summary.KeyPoint{{Claim: "A claim.", Detail: "A detail."}},
		Chapters:  []summary.Chapter{{Title: "Only chapter"}},
	}
	return &summary.Summary{
		Text:       st.Markdown(),
		Structured: st,
		Topics:     []string{"fresh-topic"},
		KeyPoints:  []string{"A claim. A detail."},
		Usage:      summary.Usage{InputTokens: 1000, OutputTokens: 200},
		Model:      "stub-default",
	}, nil
}

func (c *countingSummarizer) Complete(context.Context, string, int) (string, error) { return "", nil }

func (c *countingSummarizer) count() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.calls)
}

type fakeEmbedder struct{ calls int }

func (f *fakeEmbedder) Embed(context.Context, string) ([]float32, error) {
	f.calls++
	return make([]float32, 1024), nil
}
func (f *fakeEmbedder) Model() string { return "test-embed" }

// newDepthTestService wires a Service against the test database with a
// summarizer and an embedder that call nothing, and a completed row with a
// timed transcript and a prose summary at medium.
func newDepthTestService(t *testing.T, sum *countingSummarizer) (*Service, *storage.Video, *fakeEmbedder) {
	t.Helper()
	svc := newPollTestService(t, nil)
	embedder := &fakeEmbedder{}
	svc.settings = &fakeSettings{keys: map[string]string{"claude": "key"}}
	svc.newSummarizer = func(string, string) (summary.Summarizer, error) { return sum, nil }
	svc.summaryCfg.Provider = "claude"
	svc.embedder = embedder

	ctx := context.Background()
	v := &storage.Video{ID: uuid.New(), UserID: 1, YouTubeID: "depth_" + uuid.NewString()[:8], DetailLevel: "medium", Status: "processing"}
	if err := svc.db.InsertVideo(ctx, v); err != nil {
		t.Fatalf("insert video: %v", err)
	}
	t.Cleanup(func() { _ = svc.db.DeleteVideo(context.Background(), 1, v.ID) })
	if err := svc.db.UpdateVideoTranscript(ctx, v.ID, "the transcript", "The Title", "The Channel", "en", 600,
		json.RawMessage(`[{"s":0,"d":5,"t":"hello"},{"s":40,"d":5,"t":"again"}]`)); err != nil {
		t.Fatal(err)
	}
	if err := svc.db.UpdateVideoSummary(ctx, v.ID, "## Overview\n\nOld prose.", "medium", "claude", "old-model",
		10, 20, nil, "", json.RawMessage(`{"topics":["old-topic"]}`)); err != nil {
		t.Fatal(err)
	}
	return svc, v, embedder
}

func waitForDepth(t *testing.T, svc *Service, id uuid.UUID, depth, want string) DepthState {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		detail, err := svc.VideoDetail(context.Background(), 1, id)
		if err != nil {
			t.Fatalf("VideoDetail: %v", err)
		}
		for _, d := range detail.Depths {
			if d.Depth == depth && d.State == want {
				return d
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("depth %s did not reach %q: %+v", depth, want, detail.Depths)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// Picking a depth that is not stored writes it once; picking it again costs
// no model call, and the row keeps the summary it had.
func TestEnsureSummary_GeneratesOnceAndKeeps(t *testing.T) {
	sum := &countingSummarizer{release: make(chan struct{})}
	svc, v, embedder := newDepthTestService(t, sum)
	ctx := context.Background()

	before, err := svc.VideoDetail(ctx, 1, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	wantStates := map[string]string{"short": DepthMissing, "medium": DepthStored, "long": DepthMissing}
	for _, d := range before.Depths {
		if d.State != wantStates[d.Depth] {
			t.Errorf("before: %s is %q, want %q", d.Depth, d.State, wantStates[d.Depth])
		}
	}
	if before.Depth != "medium" || before.Structured == nil || before.Structured.Format != "prose" {
		t.Errorf("before: depth %q, structured %+v", before.Depth, before.Structured)
	}

	state, err := svc.EnsureSummary(ctx, 1, v.ID, "long")
	if err != nil {
		t.Fatalf("EnsureSummary: %v", err)
	}
	if state.State != DepthGenerating || state.StartedAt == nil {
		t.Fatalf("state = %+v, want generating with a start time", state)
	}
	// A second pick while it runs joins the running job.
	if again, err := svc.EnsureSummary(ctx, 1, v.ID, "long"); err != nil || again.State != DepthGenerating {
		t.Fatalf("second pick = %+v, %v", again, err)
	}
	close(sum.release)
	stored := waitForDepth(t, svc, v.ID, "long", DepthStored)
	if stored.ReadMinutes != 1 {
		t.Errorf("read minutes = %d, want 1", stored.ReadMinutes)
	}
	if n := sum.count(); n != 1 {
		t.Fatalf("summarizer calls = %d, want 1", n)
	}

	req := sum.calls[0]
	if req.Level != "deep" || len(req.Segments) != 2 || req.DurationSeconds != 600 {
		t.Errorf("request = level %q, %d segments, duration %d", req.Level, len(req.Segments), req.DurationSeconds)
	}

	view, err := svc.SummaryAtDepth(ctx, 1, v.ID, "long")
	if err != nil {
		t.Fatalf("SummaryAtDepth: %v", err)
	}
	if view.Format != "structured" || view.InShort != "The deep summary." || view.OutputTokens != 200 || view.Model != "stub-default" {
		t.Errorf("view = %+v", view)
	}

	if state, err := svc.EnsureSummary(ctx, 1, v.ID, "long"); err != nil || state.State != DepthStored {
		t.Fatalf("pick of a stored depth = %+v, %v", state, err)
	}
	if n := sum.count(); n != 1 {
		t.Errorf("summarizer calls after picking a stored depth = %d, want 1", n)
	}

	row, err := svc.db.GetVideo(ctx, 1, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	if row.Summary != "## Overview\n\nOld prose." || row.DetailLevel != "medium" || !strings.Contains(string(row.Metadata), "old-topic") {
		t.Errorf("the row changed: summary %q, level %q, metadata %s", row.Summary, row.DetailLevel, row.Metadata)
	}
	if embedder.calls != 0 {
		t.Errorf("embedder calls = %d, want 0 for a depth beside the row's own", embedder.calls)
	}
}

// A failed generation is reported with its error and does not block the next
// pick.
func TestEnsureSummary_FailureIsReportedAndRetried(t *testing.T) {
	sum := &countingSummarizer{err: errors.New("529 overloaded")}
	svc, v, _ := newDepthTestService(t, sum)
	ctx := context.Background()

	if _, err := svc.EnsureSummary(ctx, 1, v.ID, "short"); err != nil {
		t.Fatalf("EnsureSummary: %v", err)
	}
	failed := waitForDepth(t, svc, v.ID, "short", DepthFailed)
	if !strings.Contains(failed.Error, "529 overloaded") {
		t.Errorf("error = %q, want the summarizer's message", failed.Error)
	}

	sum.mu.Lock()
	sum.err = nil
	sum.mu.Unlock()
	if _, err := svc.EnsureSummary(ctx, 1, v.ID, "short"); err != nil {
		t.Fatalf("retry: %v", err)
	}
	waitForDepth(t, svc, v.ID, "short", DepthStored)
}

func TestEnsureSummary_Refusals(t *testing.T) {
	svc, v, _ := newDepthTestService(t, &countingSummarizer{})
	ctx := context.Background()

	if _, err := svc.EnsureSummary(ctx, 1, v.ID, "huge"); !errors.Is(err, ErrInvalidDepth) {
		t.Errorf("unknown depth: %v, want ErrInvalidDepth", err)
	}
	if _, err := svc.EnsureSummary(ctx, 1, uuid.New(), "short"); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("unknown row: %v, want ErrNotFound", err)
	}
	if _, err := svc.SummaryAtDepth(ctx, 1, v.ID, "short"); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("unwritten depth: %v, want ErrNotFound", err)
	}

	bare := &storage.Video{ID: uuid.New(), UserID: 1, YouTubeID: "bare_" + uuid.NewString()[:8], DetailLevel: "medium", Status: "pending"}
	if err := svc.db.InsertVideo(ctx, bare); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = svc.db.DeleteVideo(context.Background(), 1, bare.ID) })
	if _, err := svc.EnsureSummary(ctx, 1, bare.ID, "short"); !errors.Is(err, ErrNoTranscript) {
		t.Errorf("row without a transcript: %v, want ErrNoTranscript", err)
	}
}

// Resummarize is the one call that rewrites a stored depth, and what it
// writes becomes the row's own summary, metadata and embedding.
func TestResummarize_RewritesTheDepthAndTheRow(t *testing.T) {
	sum := &countingSummarizer{}
	svc, v, embedder := newDepthTestService(t, sum)
	ctx := context.Background()

	if err := svc.Resummarize(ctx, 1, v.ID, "long", "", ""); err != nil {
		t.Fatalf("Resummarize: %v", err)
	}
	detail, err := svc.VideoDetail(ctx, 1, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Depth != "long" || detail.DetailLevel != "deep" || detail.Status != "completed" {
		t.Errorf("row: depth %q, level %q, status %q", detail.Depth, detail.DetailLevel, detail.Status)
	}
	if detail.Structured == nil || detail.Structured.Format != "structured" || detail.Structured.InShort != "The deep summary." {
		t.Errorf("structured = %+v", detail.Structured)
	}
	if detail.Summary != detail.Structured.Text || !strings.Contains(string(detail.Metadata), "fresh-topic") {
		t.Errorf("row summary or metadata not rewritten: %q, %s", detail.Summary, detail.Metadata)
	}
	if embedder.calls != 1 {
		t.Errorf("embedder calls = %d, want 1", embedder.calls)
	}
	// The old prose at medium was only ever in the summary column, so it is
	// gone with the rewrite; long is the one stored depth.
	for _, d := range detail.Depths {
		want := DepthMissing
		if d.Depth == "long" {
			want = DepthStored
		}
		if d.State != want {
			t.Errorf("%s is %q, want %q", d.Depth, d.State, want)
		}
	}

	if err := svc.Resummarize(ctx, 1, v.ID, "long", "", ""); err != nil {
		t.Fatal(err)
	}
	if n := sum.count(); n != 2 {
		t.Errorf("summarizer calls = %d, want 2: Resummarize rewrites a stored depth", n)
	}
	if err := svc.Resummarize(ctx, 1, v.ID, "enormous", "", ""); !errors.Is(err, ErrInvalidDepth) {
		t.Errorf("unknown depth: %v, want ErrInvalidDepth", err)
	}
}

// A depth the table does not admit is refused before a row is made, rather
// than failing when the finished summary is stored.
func TestSubmitEpisode_RefusesAnUnknownDepth(t *testing.T) {
	svc := newPollTestService(t, &fakeSource{})
	_, err := svc.SubmitEpisode(context.Background(), 1, 4711, "enormous")
	if !errors.Is(err, ErrInvalidDepth) {
		t.Fatalf("error = %v, want ErrInvalidDepth", err)
	}
	var rows int
	if err := svc.db.Pool.QueryRow(context.Background(),
		`SELECT count(*) FROM videos WHERE source = 'podcast' AND external_id = '4711'`).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 0 {
		t.Errorf("rows for the refused episode = %d, want 0", rows)
	}
}
