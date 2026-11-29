package storage_test

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
)

// The token totals count every stored summary once: the row's own from the
// row, further depths from the depth table, and the depth SaveSummary wrote
// to both places not twice.
func TestGetStats_SummaryTokens(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	user, err := store.GetOrCreateUser(ctx, "tokens-"+uuid.NewString()[:8]+"@example.com", "Token Counter")
	if err != nil {
		t.Fatal(err)
	}

	// A row from before the depth table: 100 in, 200 out (completedRow), and
	// nothing stored beside it.
	completedRow(t, store, user, "tok_old_"+uuid.NewString()[:8], nil)

	// A row whose own summary went through SaveSummary (so it is in the row
	// and in the table), with a second depth written beside it.
	fresh := completedRow(t, store, user, "tok_new_"+uuid.NewString()[:8], nil)
	primary := storage.StoredSummary{Level: "medium", Text: "medium text", InputTokens: 3000, OutputTokens: 500}
	if err := store.SaveSummary(ctx, fresh.ID, primary, &storage.PrimarySummary{Metadata: json.RawMessage(`{}`)}); err != nil {
		t.Fatal(err)
	}
	beside := storage.StoredSummary{Level: "deep", Text: "long text", InputTokens: 3100, OutputTokens: 1500}
	if err := store.SaveSummary(ctx, fresh.ID, beside, nil); err != nil {
		t.Fatal(err)
	}

	// A podcast row, to tell the sources apart.
	episode := &storage.Video{
		ID: uuid.New(), UserID: user, Source: storage.SourcePodcast,
		ExternalID: "tok-ep-" + uuid.NewString()[:8], DetailLevel: "medium", Status: "processing",
	}
	if err := store.InsertVideo(ctx, episode); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.DeleteVideo(ctx, user, episode.ID) })
	pod := storage.StoredSummary{Level: "medium", Text: "episode", InputTokens: 20000, OutputTokens: 2000}
	if err := store.SaveSummary(ctx, episode.ID, pod, &storage.PrimarySummary{Metadata: json.RawMessage(`{}`)}); err != nil {
		t.Fatal(err)
	}

	// A row without any summary contributes nothing.
	bare := &storage.Video{ID: uuid.New(), UserID: user, YouTubeID: "tok_bare_" + uuid.NewString()[:8], DetailLevel: "medium", Status: "pending"}
	if err := store.InsertVideo(ctx, bare); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.DeleteVideo(ctx, user, bare.ID) })

	for _, tc := range []struct {
		source string
		want   storage.TokenTotals
	}{
		{"", storage.TokenTotals{Input: 100 + 3000 + 3100 + 20000, Output: 200 + 500 + 1500 + 2000, Summaries: 4}},
		{storage.SourceYouTube, storage.TokenTotals{Input: 100 + 3000 + 3100, Output: 200 + 500 + 1500, Summaries: 3}},
		{storage.SourcePodcast, storage.TokenTotals{Input: 20000, Output: 2000, Summaries: 1}},
	} {
		stats, err := store.GetStats(ctx, user, tc.source)
		if err != nil {
			t.Fatalf("GetStats(%q): %v", tc.source, err)
		}
		if stats.SummaryTokens != tc.want {
			t.Errorf("GetStats(%q).SummaryTokens = %+v, want %+v", tc.source, stats.SummaryTokens, tc.want)
		}
	}

	// A user without rows has no totals: the figures are scoped to the user.
	nobody, err := store.GetOrCreateUser(ctx, "tokens-none-"+uuid.NewString()[:8]+"@example.com", "No Rows")
	if err != nil {
		t.Fatal(err)
	}
	empty, err := store.GetStats(ctx, nobody, "")
	if err != nil {
		t.Fatal(err)
	}
	if empty.SummaryTokens != (storage.TokenTotals{}) {
		t.Errorf("a user without rows has totals %+v", empty.SummaryTokens)
	}
}
