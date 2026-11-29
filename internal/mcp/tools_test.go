package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/mark3labs/mcp-go/mcp"
	mkdb "github.com/meltforce/meltkit/pkg/db"
	vimmary "github.com/meltforce/vimmary"
	"github.com/meltforce/vimmary/internal/config"
	"github.com/meltforce/vimmary/internal/service"
	"github.com/meltforce/vimmary/internal/storage"
)

const testDSN = "postgres://vimmary:vimmary@localhost:5434/vimmary?sslmode=disable"

// newTestHandlers wires the MCP handlers to a real Service on the test
// database, with no provider configured: reading works, generating fails.
func newTestHandlers(t *testing.T) (*handlers, *storage.DB) {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		if os.Getenv("CI") != "" {
			t.Fatal("TEST_DATABASE_URL is not set; CI requires the test database")
		}
		dsn = testDSN
	}
	migrations, err := fs.Sub(vimmary.MigrationsFS, "migrations")
	if err != nil {
		t.Fatal(err)
	}
	if err := mkdb.RunMigrations(dsn, migrations); err != nil {
		t.Fatalf("run migrations: %v", err)
	}
	d, err := mkdb.New(context.Background(), dsn, mkdb.WithPgvector())
	if err != nil {
		t.Fatalf("connect db: %v", err)
	}
	t.Cleanup(func() { d.Close() })

	store := storage.NewDB(d)
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelError + 4}))
	svc := service.New(store, nil, nil, nil, config.Cast2MDConfig{}, "", "", noEmbedder{}, nil,
		config.SearchConfig{DefaultLimit: 10}, config.SummaryConfig{DefaultLevel: "medium"}, nil, log)
	return &handlers{svc: svc, log: log}, store
}

// noEmbedder is an instance without an embedding key: search by meaning is
// unavailable and keyword search answers alone.
type noEmbedder struct{}

func (noEmbedder) Embed(context.Context, string) ([]float32, error) {
	return nil, errors.New("no embedder in tests")
}
func (noEmbedder) Model() string { return "none" }

// rowWithMediumSummary inserts a completed row of user 1 whose medium depth
// is stored in the structured format.
func rowWithMediumSummary(t *testing.T, store *storage.DB) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	v := &storage.Video{ID: uuid.New(), UserID: 1, YouTubeID: "mcp_" + uuid.NewString()[:8], DetailLevel: "medium", Status: "processing"}
	if err := store.InsertVideo(ctx, v); err != nil {
		t.Fatalf("insert video: %v", err)
	}
	t.Cleanup(func() { _ = store.DeleteVideo(context.Background(), 1, v.ID) })
	if err := store.UpdateVideoTranscript(ctx, v.ID, "the transcript", "The Title", "The Channel", "en", 600, nil); err != nil {
		t.Fatal(err)
	}
	content := `{"in_short":"It says this.","key_points":[{"claim":"A claim.","detail":"A detail.","timestamp":90}],"chapters":[{"title":"First part","timestamp":0,"summary":"What happens."}],"action_items":[]}`
	err := store.SaveSummary(ctx, v.ID, storage.StoredSummary{
		Level: "medium", Content: json.RawMessage(content), Text: "It says this.", Language: "en", WordCount: 3,
	}, &storage.PrimarySummary{Metadata: json.RawMessage(`{"topics":["testing"]}`)})
	if err != nil {
		t.Fatalf("save summary: %v", err)
	}
	return v.ID
}

func call(args map[string]any) mcp.CallToolRequest {
	var req mcp.CallToolRequest
	req.Params.Arguments = args
	return req
}

// text returns the text of a tool result and whether it is an error.
func text(t *testing.T, res *mcp.CallToolResult) (string, bool) {
	t.Helper()
	var b strings.Builder
	for _, c := range res.Content {
		if tc, ok := c.(mcp.TextContent); ok {
			b.WriteString(tc.Text)
		}
	}
	return b.String(), res.IsError
}

// get_video carries the depths and the row's own summary laid out, the same
// answer the REST endpoint gives.
func TestGetVideo_CarriesDepthsAndStructuredSummary(t *testing.T) {
	h, store := newTestHandlers(t)
	id := rowWithMediumSummary(t, store)
	ctx := WithUserID(context.Background(), 1)

	res, err := h.getVideo(ctx, call(map[string]any{"id": id.String()}))
	if err != nil {
		t.Fatal(err)
	}
	body, isErr := text(t, res)
	if isErr {
		t.Fatalf("get_video answered an error: %s", body)
	}
	var got struct {
		Depth  string `json:"depth"`
		Depths []struct {
			Depth string `json:"depth"`
			State string `json:"state"`
		} `json:"depths"`
		Structured struct {
			Format    string `json:"format"`
			InShort   string `json:"in_short"`
			KeyPoints []struct {
				Claim     string `json:"claim"`
				Timestamp *int   `json:"timestamp"`
			} `json:"key_points"`
		} `json:"structured"`
		Summary string `json:"summary"`
	}
	if err := json.Unmarshal([]byte(body), &got); err != nil {
		t.Fatalf("get_video JSON: %v\n%s", err, body)
	}
	if got.Depth != "medium" || got.Summary != "It says this." {
		t.Errorf("depth %q, summary %q", got.Depth, got.Summary)
	}
	want := map[string]string{"short": "missing", "medium": "stored", "long": "missing"}
	if len(got.Depths) != 3 {
		t.Fatalf("depths = %+v", got.Depths)
	}
	for _, d := range got.Depths {
		if d.State != want[d.Depth] {
			t.Errorf("%s is %q, want %q", d.Depth, d.State, want[d.Depth])
		}
	}
	if got.Structured.Format != "structured" || got.Structured.InShort != "It says this." || len(got.Structured.KeyPoints) != 1 {
		t.Fatalf("structured = %+v", got.Structured)
	}
	if ts := got.Structured.KeyPoints[0].Timestamp; ts == nil || *ts != 90 {
		t.Errorf("timestamp = %v, want 90", ts)
	}
}

// get_summary reads a stored depth, says so when a depth is missing instead
// of writing it, and starts writing only when asked to.
func TestGetSummary_ReadsStoredAndGeneratesOnlyOnRequest(t *testing.T) {
	h, store := newTestHandlers(t)
	id := rowWithMediumSummary(t, store)
	ctx := WithUserID(context.Background(), 1)

	// The default depth is medium.
	res, _ := h.getSummary(ctx, call(map[string]any{"id": id.String()}))
	body, isErr := text(t, res)
	if isErr || !strings.Contains(body, `"in_short":"It says this."`) || !strings.Contains(body, `"depth":"medium"`) {
		t.Fatalf("stored depth: error=%v body=%s", isErr, body)
	}

	res, _ = h.getSummary(ctx, call(map[string]any{"id": id.String(), "depth": "long"}))
	body, isErr = text(t, res)
	if !isErr || !strings.Contains(body, "generate=true") {
		t.Errorf("missing depth without generate: error=%v body=%s", isErr, body)
	}
	if _, err := store.GetSummary(ctx, 1, id, "deep"); err == nil {
		t.Error("reading a missing depth wrote one")
	}

	res, _ = h.getSummary(ctx, call(map[string]any{"id": id.String(), "depth": "enormous"}))
	if body, isErr = text(t, res); !isErr || !strings.Contains(body, "invalid summary depth") {
		t.Errorf("unknown depth: error=%v body=%s", isErr, body)
	}

	res, _ = h.getSummary(ctx, call(map[string]any{"id": id.String(), "depth": "long", "generate": true}))
	body, isErr = text(t, res)
	if isErr || !strings.Contains(body, `"state":"generating"`) {
		t.Fatalf("generate: error=%v body=%s", isErr, body)
	}
	// No provider is configured here, so the generation ends as failed; wait
	// for it so it does not outlive the test's database connection.
	deadline := time.Now().Add(5 * time.Second)
	for {
		detail, err := h.svc.VideoDetail(ctx, 1, id)
		if err != nil {
			t.Fatal(err)
		}
		if detail.Depths[2].State == service.DepthFailed {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("long depth is %q, want failed", detail.Depths[2].State)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
