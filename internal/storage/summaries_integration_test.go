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

// Opening a summary sets read_at once; a second opening keeps the first
// time, another user's row stays unread, and a row still in the queue cannot
// be read.
func TestMarkVideoRead(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	other := secondUser(t, store)
	ytID := "read_" + uuid.NewString()[:8]
	mine := completedRow(t, store, 1, ytID, nil)
	theirs := completedRow(t, store, other, ytID, nil)

	before, err := store.GetVideo(ctx, 1, mine.ID)
	if err != nil {
		t.Fatal(err)
	}
	if before.ReadAt != nil {
		t.Fatalf("a fresh row is read at %v, want unread", before.ReadAt)
	}

	if err := store.MarkVideoRead(ctx, 1, mine.ID); err != nil {
		t.Fatalf("MarkVideoRead: %v", err)
	}
	first, err := store.GetVideo(ctx, 1, mine.ID)
	if err != nil {
		t.Fatal(err)
	}
	if first.ReadAt == nil {
		t.Fatal("read_at is still NULL after opening")
	}
	if err := store.MarkVideoRead(ctx, 1, mine.ID); err != nil {
		t.Fatalf("second MarkVideoRead: %v", err)
	}
	second, err := store.GetVideo(ctx, 1, mine.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !second.ReadAt.Equal(*first.ReadAt) {
		t.Errorf("read_at moved from %v to %v on a second opening", first.ReadAt, second.ReadAt)
	}

	// A rewrite of the shared summary is not an opening.
	if err := store.SaveSummary(ctx, theirs.ID, storage.StoredSummary{Level: "deep", Text: "rewritten"},
		&storage.PrimarySummary{Metadata: json.RawMessage(`{}`)}); err != nil {
		t.Fatal(err)
	}
	other1, err := store.GetVideo(ctx, other, theirs.ID)
	if err != nil {
		t.Fatal(err)
	}
	if other1.ReadAt != nil {
		t.Errorf("the other user's row is read at %v, want unread", other1.ReadAt)
	}
	after, err := store.GetVideo(ctx, 1, mine.ID)
	if err != nil {
		t.Fatal(err)
	}
	if after.ReadAt == nil || !after.ReadAt.Equal(*first.ReadAt) {
		t.Errorf("read_at after a rewrite = %v, want %v kept", after.ReadAt, first.ReadAt)
	}

	// Another user's ID, and a row that is not finished.
	if err := store.MarkVideoRead(ctx, 1, theirs.ID); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("another user's row: %v, want ErrNotFound", err)
	}
	queued := &storage.Video{ID: uuid.New(), UserID: 1, YouTubeID: "readq_" + uuid.NewString()[:8], DetailLevel: "medium", Status: "pending"}
	if err := store.InsertVideo(ctx, queued); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.DeleteVideo(context.Background(), 1, queued.ID) })
	if err := store.MarkVideoRead(ctx, 1, queued.ID); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("a queued row: %v, want ErrNotFound", err)
	}
}

// Related rows share a topic, the most overlap first, and name the rarest
// shared topic as the reason. Other users' rows and unfinished rows are out.
func TestListRelated(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	other := secondUser(t, store)
	tag := "rel" + uuid.NewString()[:6]
	common, rare, unrelated := tag+"-common", tag+"-rare", tag+"-other"

	row := func(userID int, topics ...string) *storage.Video {
		v := completedRow(t, store, userID, tag+"_"+uuid.NewString()[:8], nil)
		meta, _ := json.Marshal(map[string]any{"topics": topics})
		if err := store.SaveSummary(ctx, v.ID, storage.StoredSummary{Level: "medium", Text: "s"},
			&storage.PrimarySummary{Metadata: meta}); err != nil {
			t.Fatal(err)
		}
		return v
	}
	subject := row(1, common, rare)
	both := row(1, rare, common)
	one := row(1, common)
	alsoOne := row(1, common, unrelated)
	row(1, unrelated)
	row(other, common, rare)

	got, err := store.ListRelated(ctx, 1, subject.ID, 3)
	if err != nil {
		t.Fatalf("ListRelated: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("related = %+v, want 3 rows", got)
	}
	if got[0].ID != both.ID || got[0].Shared != 2 || got[0].Topic != rare {
		t.Errorf("first = %+v, want the row sharing both topics, reason %q", got[0], rare)
	}
	rest := map[uuid.UUID]bool{got[1].ID: true, got[2].ID: true}
	if !rest[one.ID] || !rest[alsoOne.ID] || got[1].Topic != common || got[1].Shared != 1 {
		t.Errorf("rest = %+v, want the two rows sharing %q", got[1:], common)
	}

	if got, err := store.ListRelated(ctx, 1, subject.ID, 1); err != nil || len(got) != 1 {
		t.Errorf("limit 1: %+v, %v", got, err)
	}
}
