package storage_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
)

// libraryRow inserts a completed row with the given transcript, summary and
// topics, in a channel of its own test.
func libraryRow(t *testing.T, store *storage.DB, userID int, source, channel, summaryText, transcript string, topics ...string) *storage.Video {
	t.Helper()
	ctx := context.Background()
	v := &storage.Video{ID: uuid.New(), UserID: userID, Source: source, DetailLevel: "medium", Status: "processing"}
	if source == storage.SourcePodcast {
		v.ExternalID = "ep-" + uuid.NewString()[:8]
	} else {
		v.YouTubeID = "lib_" + uuid.NewString()[:8]
	}
	if err := store.InsertVideo(ctx, v); err != nil {
		t.Fatalf("insert: %v", err)
	}
	t.Cleanup(func() { _ = store.DeleteVideo(context.Background(), userID, v.ID) })
	if err := store.UpdateVideoTranscript(ctx, v.ID, transcript, "Title", channel, "en", 600,
		json.RawMessage(`[{"s":0,"d":5,"t":"line one"}]`)); err != nil {
		t.Fatal(err)
	}
	if topics == nil {
		topics = []string{}
	}
	meta, _ := json.Marshal(map[string]any{"topics": topics})
	if err := store.SaveSummary(ctx, v.ID, storage.StoredSummary{
		Level: "medium", Text: summaryText, Content: json.RawMessage(`{"in_short":"` + summaryText + `"}`),
	}, &storage.PrimarySummary{Metadata: meta}); err != nil {
		t.Fatal(err)
	}
	return v
}

// The list narrows by read state and by when a row was added; both leave
// the other filters and the count in step.
func TestListRecent_ReadStateAndAddedWindow(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	channel := "win-" + uuid.NewString()[:8]

	unread := libraryRow(t, store, 1, storage.SourceYouTube, channel, "s", "t")
	read := libraryRow(t, store, 1, storage.SourceYouTube, channel, "s", "t")
	old := libraryRow(t, store, 1, storage.SourceYouTube, channel, "s", "t")
	if err := store.MarkVideoRead(ctx, 1, read.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pool.Exec(ctx, `UPDATE videos SET created_at = NOW() - INTERVAL '40 days' WHERE id = $1`, old.ID); err != nil {
		t.Fatal(err)
	}
	// A row still in the queue has no read state: neither filter lists it.
	queued := &storage.Video{ID: uuid.New(), UserID: 1, YouTubeID: "libq_" + uuid.NewString()[:8], DetailLevel: "medium", Status: "pending", Channel: channel}
	if err := store.InsertVideo(ctx, queued); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.DeleteVideo(context.Background(), 1, queued.ID) })
	if _, err := store.Pool.Exec(ctx, `UPDATE videos SET channel = $2 WHERE id = $1`, queued.ID, channel); err != nil {
		t.Fatal(err)
	}

	list := func(f storage.ListFilters) map[uuid.UUID]bool {
		t.Helper()
		f.ChannelExact = channel
		rows, total, err := store.ListRecent(ctx, 1, f, 50, 0)
		if err != nil {
			t.Fatalf("ListRecent(%+v): %v", f, err)
		}
		if total != len(rows) {
			t.Errorf("total %d, rows %d", total, len(rows))
		}
		got := map[uuid.UUID]bool{}
		for _, r := range rows {
			got[r.ID] = true
		}
		return got
	}

	if got := list(storage.ListFilters{}); len(got) != 4 {
		t.Errorf("unfiltered = %d rows, want 4", len(got))
	}
	if got := list(storage.ListFilters{Read: storage.ReadUnread}); len(got) != 2 || !got[unread.ID] || !got[old.ID] {
		t.Errorf("unread = %v, want the two finished rows nobody opened", got)
	}
	if got := list(storage.ListFilters{Read: storage.ReadRead}); len(got) != 1 || !got[read.ID] {
		t.Errorf("read = %v", got)
	}
	month := time.Now().AddDate(0, 0, -30)
	if got := list(storage.ListFilters{AddedFrom: &month}); len(got) != 3 || got[old.ID] {
		t.Errorf("last month = %v, want all but the old row", got)
	}
	if got := list(storage.ListFilters{AddedTo: &month}); len(got) != 1 || !got[old.ID] {
		t.Errorf("before last month = %v, want the old row", got)
	}
	if got := list(storage.ListFilters{AddedFrom: &month, Read: storage.ReadUnread}); len(got) != 1 || !got[unread.ID] {
		t.Errorf("unread of the last month = %v", got)
	}
}

// The stats count finished rows nobody opened, per source; the facets list
// the languages.
func TestStatsUnreadAndLanguageFacets(t *testing.T) {
	store := emptyTestDB(t)
	ctx := context.Background()

	video := libraryRow(t, store, 1, storage.SourceYouTube, "A", "s", "t")
	libraryRow(t, store, 1, storage.SourcePodcast, "B", "s", "t")
	opened := libraryRow(t, store, 1, storage.SourceYouTube, "A", "s", "t")
	if err := store.MarkVideoRead(ctx, 1, opened.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pool.Exec(ctx, `UPDATE videos SET language = 'de' WHERE id = $1`, video.ID); err != nil {
		t.Fatal(err)
	}

	for source, want := range map[string]int{"": 2, storage.SourceYouTube: 1, storage.SourcePodcast: 1} {
		stats, err := store.GetStats(ctx, 1, source)
		if err != nil {
			t.Fatal(err)
		}
		if stats.UnreadCount != want {
			t.Errorf("unread for source %q = %d, want %d", source, stats.UnreadCount, want)
		}
	}

	facets, err := store.ListVideoFacets(ctx, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(facets.Languages) != 2 || facets.Languages[0] != (storage.LanguageCount{Language: "en", Count: 2}) || facets.Languages[1].Language != "de" {
		t.Errorf("languages = %+v", facets.Languages)
	}
	if facets, _ := store.ListVideoFacets(ctx, 1, storage.SourcePodcast); len(facets.Languages) != 1 {
		t.Errorf("podcast languages = %+v", facets.Languages)
	}
}

// The content of a search hit: structured only while the stored depth is
// the row's summary, segments and the row's own figures along, and no other
// user's rows.
func TestListSearchContent(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	other := secondUser(t, store)

	mine := libraryRow(t, store, 1, storage.SourceYouTube, "C", "the summary", "the transcript")
	stale := libraryRow(t, store, 1, storage.SourceYouTube, "C", "old text", "t")
	theirs := libraryRow(t, store, other, storage.SourceYouTube, "C", "s", "t")
	// What an image from before the depth table does: it rewrites the column.
	if _, err := store.Pool.Exec(ctx, `UPDATE videos SET summary = 'rewritten' WHERE id = $1`, stale.ID); err != nil {
		t.Fatal(err)
	}

	got, err := store.ListSearchContent(ctx, 1, []uuid.UUID{mine.ID, stale.ID, theirs.ID, uuid.New()})
	if err != nil {
		t.Fatalf("ListSearchContent: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("rows = %d, want the user's two", len(got))
	}
	byID := map[uuid.UUID]storage.SearchContent{}
	for _, c := range got {
		byID[c.ID] = c
	}
	m := byID[mine.ID]
	if m.Summary != "the summary" || m.Transcript != "the transcript" || len(m.Structured) == 0 || len(m.Segments) == 0 || m.DurationSeconds != 600 {
		t.Errorf("content = %+v", m)
	}
	if s := byID[stale.ID]; s.Summary != "rewritten" || s.Structured != nil {
		t.Errorf("a stored depth that is not the row's summary came along: %+v", s)
	}
	if got, err := store.ListSearchContent(ctx, 1, nil); err != nil || got != nil {
		t.Errorf("no IDs: %v, %v", got, err)
	}
}

// Term statistics count rows and occurrences in summaries and transcripts,
// case-insensitive and literal, per source, and name the first row, the
// channel with the most and the matches' topics.
func TestTermStatsAndOccurrences(t *testing.T) {
	store := emptyTestDB(t)
	ctx := context.Background()

	first := libraryRow(t, store, 1, storage.SourceYouTube, "Engineer", "The Harness holds. A harness.", "harness harness HARNESS", "agents", "tools")
	second := libraryRow(t, store, 1, storage.SourceYouTube, "Engineer", "Nothing here.", "one harness", "agents")
	episode := libraryRow(t, store, 1, storage.SourcePodcast, "Show", "A harness.", "no mention", "ops")
	libraryRow(t, store, 1, storage.SourceYouTube, "Other", "100% unrelated", "also not", "agents")
	if _, err := store.Pool.Exec(ctx, `UPDATE videos SET created_at = '2026-09-03T10:00:00Z' WHERE id = $1`, second.ID); err != nil {
		t.Fatal(err)
	}

	stats, err := store.GetTermStats(ctx, 1, "harness", "")
	if err != nil {
		t.Fatalf("GetTermStats: %v", err)
	}
	if stats.InSummaries != (storage.TermCount{Items: 2, Occurrences: 3}) || stats.InTranscripts != (storage.TermCount{Items: 2, Occurrences: 4}) {
		t.Errorf("summaries %+v, transcripts %+v", stats.InSummaries, stats.InTranscripts)
	}
	if stats.FirstSeen == nil || stats.FirstSeen.UTC().Format("2006-01-02") != "2026-09-03" {
		t.Errorf("first seen = %v", stats.FirstSeen)
	}
	if stats.MostFrom == nil || *stats.MostFrom != (storage.ChannelCount{Channel: "Engineer", Count: 2}) {
		t.Errorf("most from = %+v", stats.MostFrom)
	}
	if len(stats.Topics) != 3 || stats.Topics[0] != (storage.TopicCount{Topic: "agents", Count: 2}) {
		t.Errorf("topics = %+v", stats.Topics)
	}

	podcast, err := store.GetTermStats(ctx, 1, "harness", storage.SourcePodcast)
	if err != nil {
		t.Fatal(err)
	}
	if podcast.InSummaries.Items != 1 || podcast.InTranscripts.Items != 0 || podcast.MostFrom.Channel != "Show" {
		t.Errorf("podcast stats = %+v", podcast)
	}

	// % is a character, not a wildcard.
	if percent, _ := store.GetTermStats(ctx, 1, "%", ""); percent.InSummaries.Items != 1 {
		t.Errorf("literal %% found in %d summaries, want 1", percent.InSummaries.Items)
	}
	if none, err := store.GetTermStats(ctx, 1, "kubernetes", ""); err != nil || none.InSummaries.Items != 0 || none.FirstSeen != nil || none.MostFrom != nil || none.Topics == nil {
		t.Errorf("unknown term = %+v, %v", none, err)
	}
	if empty, err := store.GetTermStats(ctx, 1, "", ""); err != nil || empty.InSummaries.Items != 0 {
		t.Errorf("empty term = %+v, %v", empty, err)
	}

	total, err := store.CountTermOccurrences(ctx, 1, "harness", []uuid.UUID{first.ID, episode.ID})
	if err != nil || total != 6 {
		t.Errorf("occurrences in two rows = %d, %v; want 6", total, err)
	}
	if total, _ := store.CountTermOccurrences(ctx, 1, "harness", nil); total != 0 {
		t.Errorf("no rows: %d", total)
	}
}
