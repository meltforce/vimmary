package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

func TestListedVideo(t *testing.T) {
	id := uuid.New()
	content, _ := json.Marshal(summary.Structured{
		InShort:  "It says this.",
		Chapters: []summary.Chapter{{Title: "One"}, {Title: "Two"}},
	})

	// A structured summary: teaser, chapter count, read time from the stored count.
	got := listedVideo(storage.Video{ID: id, Summary: "text"}, map[uuid.UUID]storage.OwnSummary{
		id: {Content: content, WordCount: 460},
	})
	if got.InShort != "It says this." || got.ChapterCount != 2 || got.ReadMinutes != 2 {
		t.Errorf("structured row = %q, %d chapters, %d min", got.InShort, got.ChapterCount, got.ReadMinutes)
	}

	// A prose row (no stored depth matches): no teaser field, read time from the column.
	prose := listedVideo(storage.Video{ID: id, Summary: strings.Repeat("word ", 700)}, nil)
	if prose.InShort != "" || prose.ChapterCount != 0 || prose.ReadMinutes != 3 {
		t.Errorf("prose row = %q, %d chapters, %d min", prose.InShort, prose.ChapterCount, prose.ReadMinutes)
	}

	// A stored depth without structured content is prose with a stored word count.
	stored := listedVideo(storage.Video{ID: id, Summary: "text"}, map[uuid.UUID]storage.OwnSummary{id: {WordCount: 230}})
	if stored.InShort != "" || stored.ReadMinutes != 1 {
		t.Errorf("stored prose row = %q, %d min", stored.InShort, stored.ReadMinutes)
	}

	// A row without a summary has nothing to read yet.
	if queued := listedVideo(storage.Video{ID: id}, nil); queued.ReadMinutes != 0 {
		t.Errorf("queued row read minutes = %d, want 0", queued.ReadMinutes)
	}
}

// The list carries the teaser of a row whose own depth is stored, serves a
// row from before the depth table as prose, and ignores a stored depth that
// no longer matches the summary column.
func TestListRecentRows(t *testing.T) {
	svc, prose, _ := newDepthTestService(t, &countingSummarizer{})
	ctx := context.Background()

	insert := func() *storage.Video {
		v := &storage.Video{ID: uuid.New(), UserID: 1, YouTubeID: "rows_" + uuid.NewString()[:8], DetailLevel: "medium", Status: "processing"}
		if err := svc.db.InsertVideo(ctx, v); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = svc.db.DeleteVideo(context.Background(), 1, v.ID) })
		return v
	}
	st := summary.Structured{InShort: "The teaser.", Chapters: []summary.Chapter{{Title: "A"}, {Title: "B"}, {Title: "C"}}}
	content, _ := json.Marshal(st)
	save := func(v *storage.Video) {
		if err := svc.db.SaveSummary(ctx, v.ID, storage.StoredSummary{Level: "medium", Content: content, Text: st.Markdown(), WordCount: 500},
			&storage.PrimarySummary{Metadata: json.RawMessage(`{}`)}); err != nil {
			t.Fatal(err)
		}
	}
	structured := insert()
	save(structured)
	stale := insert()
	save(stale)
	// What an image from before the depth table does on Resummarize.
	if err := svc.db.UpdateVideoSummary(ctx, stale.ID, "Rewritten by the previous image.", "medium", "claude", "m", 1, 1, nil, "", json.RawMessage(`{}`)); err != nil {
		t.Fatal(err)
	}

	byID := map[uuid.UUID]ListedVideo{}
	for _, id := range []*storage.Video{structured, stale, prose} {
		rows, _, err := svc.ListRecentRows(ctx, 1, storage.ListFilters{YouTubeID: mustYouTubeID(t, svc, id.ID)}, 5, 0)
		if err != nil {
			t.Fatalf("ListRecentRows: %v", err)
		}
		if len(rows) != 1 {
			t.Fatalf("rows = %d, want 1", len(rows))
		}
		byID[id.ID] = rows[0]
	}

	if r := byID[structured.ID]; r.InShort != "The teaser." || r.ChapterCount != 3 || r.ReadMinutes != 2 || r.Summary == "" {
		t.Errorf("structured row = %q, %d chapters, %d min", r.InShort, r.ChapterCount, r.ReadMinutes)
	}
	if r := byID[stale.ID]; r.InShort != "" || r.ChapterCount != 0 || r.ReadMinutes != 1 {
		t.Errorf("row with a stale stored depth = %q, %d chapters, %d min; want the column served as prose", r.InShort, r.ChapterCount, r.ReadMinutes)
	}
	if r := byID[prose.ID]; r.InShort != "" || r.ReadMinutes != 1 || r.Summary != "## Overview\n\nOld prose." {
		t.Errorf("prose row = %q, %d min, summary %q", r.InShort, r.ReadMinutes, r.Summary)
	}
}

func mustYouTubeID(t *testing.T, svc *Service, id uuid.UUID) string {
	t.Helper()
	v, err := svc.db.GetVideo(context.Background(), 1, id)
	if err != nil {
		t.Fatal(err)
	}
	return v.YouTubeID
}
