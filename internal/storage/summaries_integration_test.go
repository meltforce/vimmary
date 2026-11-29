package storage_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
)

func shortSummary(text string) storage.StoredSummary {
	return storage.StoredSummary{
		Level:        "short",
		Content:      json.RawMessage(`{"in_short":"Two sentences.","key_points":[],"chapters":[],"action_items":[]}`),
		Text:         text,
		Language:     "en",
		Provider:     "claude",
		Model:        "claude-sonnet-5-5",
		InputTokens:  300,
		OutputTokens: 40,
		WordCount:    2,
	}
}

// A depth written beside the row's own summary is stored and readable, and
// the row keeps the summary, level and status it had.
func TestSaveSummary_SecondaryLeavesTheRowAlone(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	v := completedRow(t, store, 1, "sum_sec_"+uuid.NewString()[:8], nil)

	if err := store.SaveSummary(ctx, v.ID, shortSummary("Two sentences."), nil); err != nil {
		t.Fatalf("SaveSummary: %v", err)
	}

	row, err := store.GetVideo(ctx, 1, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	if row.Summary != "the summary" || row.DetailLevel != "medium" || row.SummaryProvider != "claude" {
		t.Errorf("row changed: summary %q, level %q, provider %q", row.Summary, row.DetailLevel, row.SummaryProvider)
	}

	got, err := store.GetSummary(ctx, 1, v.ID, "short")
	if err != nil {
		t.Fatalf("GetSummary: %v", err)
	}
	if got.Text != "Two sentences." || got.WordCount != 2 || got.OutputTokens != 40 || len(got.Content) == 0 {
		t.Errorf("stored summary = %+v", got)
	}
	if _, err := store.GetSummary(ctx, 1, v.ID, "deep"); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("GetSummary(deep) error = %v, want ErrNotFound", err)
	}

	// A second write of the same depth replaces the first.
	again := shortSummary("Rewritten.")
	again.Content = nil
	if err := store.SaveSummary(ctx, v.ID, again, nil); err != nil {
		t.Fatalf("second SaveSummary: %v", err)
	}
	all, err := store.ListSummaries(ctx, 1, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 1 || all[0].Text != "Rewritten." || all[0].Content != nil {
		t.Errorf("after rewrite: %+v", all)
	}
}

// A primary summary becomes the summary on every user's row of the content,
// and the stored depth is readable through each of them.
func TestSaveSummary_PrimaryRewritesEveryUsersRow(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	other := secondUser(t, store)
	ytID := "sum_pri_" + uuid.NewString()[:8]
	first := completedRow(t, store, 1, ytID, nil)
	second := completedRow(t, store, other, ytID, nil)

	deep := storage.StoredSummary{Level: "deep", Text: "the long one", Provider: "mistral", Model: "mistral-large-latest", WordCount: 3}
	err := store.SaveSummary(ctx, second.ID, deep, &storage.PrimarySummary{
		Embedding:      make([]float32, 1024),
		EmbeddingModel: "test-embed",
		Metadata:       json.RawMessage(`{"topics":["rewritten"]}`),
	})
	if err != nil {
		t.Fatalf("SaveSummary: %v", err)
	}

	row, err := store.GetVideo(ctx, 1, first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if row.Summary != "the long one" || row.DetailLevel != "deep" || row.SummaryProvider != "mistral" || row.Status != "completed" {
		t.Errorf("first user's row = summary %q, level %q, provider %q, status %q",
			row.Summary, row.DetailLevel, row.SummaryProvider, row.Status)
	}
	if !strings.Contains(string(row.Metadata), "rewritten") {
		t.Errorf("metadata = %s", row.Metadata)
	}
	for _, c := range []struct {
		user int
		id   uuid.UUID
	}{{1, first.ID}, {other, second.ID}} {
		if _, err := store.GetSummary(ctx, c.user, c.id, "deep"); err != nil {
			t.Errorf("GetSummary for user %d: %v", c.user, err)
		}
	}
	// Another user's row ID does not open the summary.
	if _, err := store.GetSummary(ctx, 1, second.ID, "deep"); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("GetSummary across users error = %v, want ErrNotFound", err)
	}
}

func TestSaveSummary_UnknownRow(t *testing.T) {
	store := setupTestDB(t)
	err := store.SaveSummary(context.Background(), uuid.New(), shortSummary("x"), nil)
	if !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("error = %v, want ErrNotFound", err)
	}
}

// The stored depths go with the last row of their content, not before.
func TestDeleteVideo_RemovesSummariesWithTheLastRow(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	other := secondUser(t, store)
	ytID := "sum_del_" + uuid.NewString()[:8]
	first := completedRow(t, store, 1, ytID, nil)
	second := completedRow(t, store, other, ytID, nil)
	if err := store.SaveSummary(ctx, first.ID, shortSummary("kept"), nil); err != nil {
		t.Fatal(err)
	}

	count := func() int {
		var n int
		if err := store.Pool.QueryRow(ctx,
			`SELECT count(*) FROM video_summaries WHERE source = 'youtube' AND external_id = $1`, ytID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	if err := store.DeleteVideo(ctx, 1, first.ID); err != nil {
		t.Fatal(err)
	}
	if got := count(); got != 1 {
		t.Fatalf("summaries after the first delete = %d, want 1: the other user still has the row", got)
	}
	if err := store.DeleteVideo(ctx, other, second.ID); err != nil {
		t.Fatal(err)
	}
	if got := count(); got != 0 {
		t.Errorf("summaries after the last delete = %d, want 0", got)
	}
}
