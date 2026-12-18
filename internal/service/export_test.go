package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

func TestPdfFileName(t *testing.T) {
	for _, c := range []struct{ title, depth, want string }{
		{"Postgres indexes", "medium", "Postgres indexes (Medium).pdf"},
		{"AC/DC: live? \"yes\"", "long", "AC DC live yes (Long).pdf"},
		{"Wärmepumpen im Altbau", "short", "Wärmepumpen im Altbau (Short).pdf"},
		{"  ...  ", "medium", "Summary (Medium).pdf"},
		{"Ends with a dot.", "", "Ends with a dot.pdf"},
	} {
		if got := pdfFileName(c.title, c.depth); got != c.want {
			t.Errorf("pdfFileName(%q, %q) = %q, want %q", c.title, c.depth, got, c.want)
		}
	}
}

func TestPdfDocument_StructuredVideoLinksIntoTheVideo(t *testing.T) {
	published := time.Date(2026, 11, 10, 9, 0, 0, 0, time.UTC)
	ts := 90
	video := &storage.Video{
		Source: "youtube", YouTubeID: "abc123", Title: "T", Channel: "C", DurationSeconds: 900,
		PublishedAt: &published, CreatedAt: published.Add(48 * time.Hour), DetailLevel: "medium",
		Metadata: json.RawMessage(`{"topics":["go","sql"],"key_points":["legacy"]}`),
	}
	view := &SummaryView{
		Depth: "medium", Format: "structured", InShort: "It says this.", ReadMinutes: 3,
		KeyPoints: []summary.KeyPoint{{Claim: "A claim.", Timestamp: &ts}},
		Language:  "en", Provider: "claude", Model: "m",
	}
	doc := pdfDocument(video, view)
	if doc.URL != "https://www.youtube.com/watch?v=abc123" || doc.SeekURL != doc.URL+"&t=" {
		t.Errorf("URL = %q, SeekURL = %q", doc.URL, doc.SeekURL)
	}
	if doc.Structured == nil || doc.Structured.InShort != "It says this." || len(doc.Structured.KeyPoints) != 1 {
		t.Errorf("structured = %+v", doc.Structured)
	}
	if !doc.Date.Equal(published) {
		t.Errorf("date = %v, want the publication date", doc.Date)
	}
	if len(doc.Topics) != 2 || doc.LegacyKeyPoints != nil || doc.Podcast {
		t.Errorf("doc = %+v", doc)
	}
}

func TestPdfDocument_ProseTakesTheRowsKeyPointsOnlyAtItsOwnDepth(t *testing.T) {
	video := &storage.Video{
		Source: "podcast", SourceURL: "https://example.com/ep/1", Title: "Episode", DetailLevel: "deep",
		CreatedAt: time.Now(), Metadata: json.RawMessage(`{"key_points":["12:04 — A point."],"action_items":["Do it."]}`),
	}
	own := pdfDocument(video, &SummaryView{Depth: "long", Format: "prose", Text: "## Overview\n\nProse."})
	if own.Prose == "" || own.Structured != nil || len(own.LegacyKeyPoints) != 1 || len(own.LegacyActionItems) != 1 {
		t.Errorf("own depth = %+v", own)
	}
	if !own.Podcast || own.URL != "https://example.com/ep/1" || own.SeekURL != "" {
		t.Errorf("a podcast links its page and seeks nowhere: %+v", own)
	}
	other := pdfDocument(video, &SummaryView{Depth: "short", Format: "prose", Text: "Short prose."})
	if other.LegacyKeyPoints != nil || other.LegacyActionItems != nil {
		t.Errorf("another depth took the row's key points: %+v", other)
	}
}

func TestSummaryPDF(t *testing.T) {
	svc, v, _ := newDepthTestService(t, &countingSummarizer{})
	ctx := context.Background()

	name, data, err := svc.SummaryPDF(ctx, 1, v.ID, "medium")
	if err != nil {
		t.Fatalf("SummaryPDF: %v", err)
	}
	if name != "The Title (Medium).pdf" {
		t.Errorf("name = %q", name)
	}
	if !bytes.HasPrefix(data, []byte("%PDF-")) {
		t.Errorf("not a PDF: %q", data[:min(len(data), 16)])
	}

	// A depth not written yet is not written for the export.
	if _, _, err := svc.SummaryPDF(ctx, 1, v.ID, "long"); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("missing depth: err = %v, want ErrNotFound", err)
	}
	if _, _, err := svc.SummaryPDF(ctx, 1, v.ID, "extra"); !errors.Is(err, ErrInvalidDepth) {
		t.Errorf("unknown depth: err = %v, want ErrInvalidDepth", err)
	}
	if _, _, err := svc.SummaryPDF(ctx, 2, v.ID, "medium"); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("another user's row: err = %v, want ErrNotFound", err)
	}
	if _, _, err := svc.SummaryPDF(ctx, 1, uuid.New(), "medium"); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("unknown row: err = %v, want ErrNotFound", err)
	}
}
