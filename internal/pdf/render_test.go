package pdf

import (
	"bytes"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/meltforce/vimmary/internal/summary"
)

func ptr(n int) *int { return &n }

func sampleDoc() Document {
	long := strings.Repeat("The planner weighs the cost of reading the index against a sequential scan, and on a small table the scan wins. ", 6)
	return Document{
		Title:           "Postgres indexes in fifteen minutes: B-tree, GIN, BRIN and when to drop them",
		Channel:         "Fixture Engineering",
		URL:             "https://www.youtube.com/watch?v=fxTalk00001",
		SeekURL:         "https://www.youtube.com/watch?v=fxTalk00001&t=",
		Date:            time.Date(2026, 11, 10, 9, 0, 0, 0, time.UTC),
		DurationSeconds: 912,
		Topics:          []string{"postgres", "databases", "performance"},
		Depth:           "medium",
		ReadMinutes:     4,
		Structured: &summary.Structured{
			InShort: "Indexes trade write time and disk for read speed. Pick the type by the **query**, measure with `EXPLAIN`, and drop what the planner never uses.",
			KeyPoints: []summary.KeyPoint{
				{Claim: "B-tree is the default for a reason.", Detail: "Sorted keys serve equality, ranges and ORDER BY.", Timestamp: ptr(90)},
				{Claim: "GIN indexes what is inside a value.", Detail: "JSONB keys, array elements and words map to the rows that contain them.", Timestamp: nil},
			},
			Chapters: []summary.Chapter{
				{Title: "Why an index", Timestamp: ptr(0), Summary: long + "\n\n> Measure first, then index.\n\n" + long},
				{Title: "B-tree", Timestamp: ptr(125), Summary: long},
			},
			ActionItems: []string{"**Run EXPLAIN on the slowest query first.** It shows whether an index is used."},
			References:  []summary.Reference{{Text: "pg_stat_user_indexes", Kind: "view"}},
		},
		Language:    "en",
		Provider:    "claude",
		Model:       "claude-sonnet-5-5",
		GeneratedAt: time.Date(2026, 12, 1, 7, 28, 0, 0, time.UTC),
	}
}

// pdfPages is the text an uncompressed PDF draws, one string per page, its
// pieces joined by spaces, and the vertical positions (in points from the
// bottom) they are drawn at.
type pdfPage struct {
	text string
	ys   []float64
}

var (
	pageSplit = regexp.MustCompile(`/Type /Page\b[^s]`)
	textOp    = regexp.MustCompile(`BT ([\d.]+) ([\d.]+) Td \(((?:\\.|[^\\)])*)\) Tj ET`)
)

func pdfPages(t *testing.T, data []byte) []pdfPage {
	t.Helper()
	var pages []pdfPage
	// fpdf writes each page's content stream right after its page object.
	parts := pageSplit.Split(string(data), -1)
	for _, part := range parts[1:] {
		var words []string
		var ys []float64
		for _, m := range textOp.FindAllStringSubmatch(part, -1) {
			y, _ := strconv.ParseFloat(m[2], 64)
			ys = append(ys, y)
			words = append(words, decodeUTF16(unescape(m[3])))
		}
		pages = append(pages, pdfPage{text: strings.Join(words, " "), ys: ys})
	}
	return pages
}

func unescape(s string) []byte {
	var out []byte
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			i++
			switch s[i] {
			case 'n':
				out = append(out, '\n')
			case 'r':
				out = append(out, '\r')
			case 't':
				out = append(out, '\t')
			case 'b':
				out = append(out, '\b')
			case 'f':
				out = append(out, '\f')
			default:
				out = append(out, s[i])
			}
			continue
		}
		out = append(out, s[i])
	}
	return out
}

func decodeUTF16(b []byte) string {
	u := make([]uint16, 0, len(b)/2)
	for i := 0; i+1 < len(b); i += 2 {
		u = append(u, uint16(b[i])<<8|uint16(b[i+1]))
	}
	return string(utf16.Decode(u))
}

func renderPlain(t *testing.T, doc Document) []byte {
	t.Helper()
	data, err := render(doc, false)
	if err != nil {
		t.Fatalf("render: %v", err)
	}
	if !bytes.HasPrefix(data, []byte("%PDF-")) || !bytes.Contains(data, []byte("%%EOF")) {
		t.Fatalf("not a PDF: %q…", data[:min(len(data), 20)])
	}
	return data
}

func allText(pages []pdfPage) string {
	var b strings.Builder
	for _, p := range pages {
		b.WriteString(p.text)
		b.WriteString("\n")
	}
	return b.String()
}

func TestRenderStructuredSummary(t *testing.T) {
	data := renderPlain(t, sampleDoc())
	text := allText(pdfPages(t, data))

	for _, want := range []string{
		"Postgres indexes in fifteen minutes:",
		"Fixture Engineering",
		"Nov 10, 2026",
		"15 min",
		"4 min read",
		"Key points",
		"B-tree is the default for a reason.",
		"Chapter by chapter",
		"Measure first, then index.",
		"Things to try",
		"Mentioned",
		"pg_stat_user_indexes",
		"VIEW",
		"postgres · databases · performance",
		"Medium · English · claude · claude-sonnet-5-5 · Dec 1, 2026",
	} {
		if !strings.Contains(squash(text), squash(want)) {
			t.Errorf("text lacks %q", want)
		}
	}
	// Markup is read, not printed.
	if strings.Contains(text, "**") || strings.Contains(text, "`") {
		t.Errorf("inline markup printed verbatim:\n%s", text)
	}
}

// squash joins the words of s with single spaces, so that text drawn word by
// word compares with a sentence.
func squash(s string) string { return strings.Join(strings.Fields(s), " ") }

func TestRenderLinksTimestampsIntoTheVideo(t *testing.T) {
	data := string(renderPlain(t, sampleDoc()))
	for _, want := range []string{
		"/URI (https://www.youtube.com/watch?v=fxTalk00001&t=90)",
		"/URI (https://www.youtube.com/watch?v=fxTalk00001&t=125)",
		"/URI (https://www.youtube.com/watch?v=fxTalk00001)",
	} {
		if !strings.Contains(data, want) {
			t.Errorf("no link %s", want)
		}
	}
	pages := pdfPages(t, []byte(data))
	if !strings.Contains(allText(pages), "1:30") {
		t.Error("key point timestamp 1:30 not printed")
	}
}

func TestRenderWithoutSeekURLPrintsNoTimestamps(t *testing.T) {
	doc := sampleDoc()
	doc.Podcast = true
	doc.SeekURL = ""
	doc.URL = "https://example.com/episodes/101"
	data := string(renderPlain(t, doc))
	if strings.Contains(data, "&t=") {
		t.Error("a timestamp link without a video to seek in")
	}
	text := allText(pdfPages(t, []byte(data)))
	if strings.Contains(text, "1:30") {
		t.Error("timestamp printed for a source without seeking")
	}
	for _, want := range []string{"P O D C A S T", "Segment by segment", "Takeaways"} {
		if !strings.Contains(text, want) {
			t.Errorf("podcast text lacks %q", want)
		}
	}
}

func TestRenderConversation(t *testing.T) {
	doc := sampleDoc()
	doc.Podcast = true
	doc.Structured.People = []summary.Person{{Name: "Mara Lind", Role: "Host"}, {Name: "Jonas Keller", Role: "Guest · storage engineer"}}
	doc.Structured.Disagreements = []summary.Disagreement{{
		Question: "Do checksums make a restore test unnecessary?",
		Positions: []summary.Position{
			{Speaker: "Mara Lind", Position: "Mostly."},
			{Speaker: "Jonas Keller", Position: "No. A checksum verifies the copy, not the procedure."},
		},
	}}
	text := squash(allText(pdfPages(t, renderPlain(t, doc))))
	for _, want := range []string{"Mara Lind Host", "Guest · storage engineer", "Where they disagree", "Do checksums make a restore test unnecessary?", "A checksum verifies the copy"} {
		if !strings.Contains(text, want) {
			t.Errorf("conversation lacks %q", want)
		}
	}
}

func TestRenderShortDepthListsChapterTitles(t *testing.T) {
	doc := sampleDoc()
	doc.Depth = "short"
	for i := range doc.Structured.Chapters {
		doc.Structured.Chapters[i].Summary = ""
	}
	text := allText(pdfPages(t, renderPlain(t, doc)))
	if strings.Contains(text, "Chapter by chapter") {
		t.Error("an empty retelling got its section")
	}
	if !strings.Contains(text, "Chapters") || !strings.Contains(text, "Why an index") {
		t.Errorf("chapter titles missing:\n%s", text)
	}
}

func TestRenderProseSummary(t *testing.T) {
	doc := sampleDoc()
	doc.Structured = nil
	doc.Prose = "## Overview\n\nThe talk explains *how* a heat pump works and what decides its **efficiency**.\n\n" +
		"- Large radiators\n- Low flow temperature\n  1. nested one\n\n> A quote.\n\n<div>raw html</div>\n\nSee [the docs](https://example.com/docs)."
	doc.LegacyKeyPoints = []string{"12:04 — Flow temperature decides the efficiency.", "No time on this one."}
	doc.LegacyActionItems = []string{"Measure the flow temperature."}
	data := string(renderPlain(t, doc))
	text := squash(allText(pdfPages(t, []byte(data))))
	for _, want := range []string{"Overview", "how a heat pump works", "efficiency.", "Large radiators", "nested one", "A quote.", "the docs", "Key points", "Flow temperature decides", "12:04", "Things to try"} {
		if !strings.Contains(text, want) {
			t.Errorf("prose lacks %q", want)
		}
	}
	if strings.Contains(text, "raw html") || strings.Contains(text, "##") {
		t.Errorf("markup printed: %s", text)
	}
	for _, want := range []string{"/URI (https://example.com/docs)", "/URI (https://www.youtube.com/watch?v=fxTalk00001&t=724)"} {
		if !strings.Contains(data, want) {
			t.Errorf("no link %s", want)
		}
	}
}

func TestRenderBreaksPagesInsideTheMargins(t *testing.T) {
	doc := sampleDoc()
	for i := range 12 {
		doc.Structured.Chapters = append(doc.Structured.Chapters, summary.Chapter{
			Title: fmt.Sprintf("Chapter %d", i+3), Summary: doc.Structured.Chapters[0].Summary,
		})
	}
	pages := pdfPages(t, renderPlain(t, doc))
	if len(pages) < 3 {
		t.Fatalf("pages = %d, want several", len(pages))
	}
	footerY := 14.0 / ptMM // the footer's baseline, in points from the bottom
	minY := marginBottom / ptMM
	maxY := (pageH - marginTop) / ptMM
	for i, p := range pages {
		if want := fmt.Sprintf("%d / %d", i+1, len(pages)); !strings.Contains(p.text, want) {
			t.Errorf("page %d lacks its number %q", i+1, want)
		}
		for _, y := range p.ys {
			if y < footerY-0.5 || (y > footerY+0.5 && y < minY-1) || y > maxY {
				t.Errorf("page %d: text at %.1fpt, outside the text area", i+1, y)
			}
		}
	}
	if !strings.Contains(pages[1].text, "Postgres indexes") {
		t.Error("the footer of page 2 does not carry the title")
	}
}

func TestRenderOutline(t *testing.T) {
	data := string(renderPlain(t, sampleDoc()))
	for _, title := range []string{"In short", "Key points", "Chapter by chapter", "Why an index"} {
		if !strings.Contains(data, "/Title ("+string(utf16BOM(title))+")") {
			t.Errorf("outline lacks %q", title)
		}
	}
}

func utf16BOM(s string) []byte {
	out := []byte{0xfe, 0xff}
	for _, u := range utf16.Encode([]rune(s)) {
		out = append(out, byte(u>>8), byte(u))
	}
	return out
}

func TestRenderDropsWhatTheFontsLack(t *testing.T) {
	doc := sampleDoc()
	doc.Title = "Wärmepumpen 🔥 im Altbau — 中文"
	text := allText(pdfPages(t, renderPlain(t, doc)))
	if !strings.Contains(text, "Wärmepumpen") || !strings.Contains(text, "Altbau —") {
		t.Errorf("title not printed: %s", text)
	}
	if strings.ContainsAny(text, "🔥中") {
		t.Error("printed a character no face has")
	}
}

func TestRenderCutsAWordWiderThanTheColumn(t *testing.T) {
	doc := sampleDoc()
	doc.Structured.InShort = "See https://example.com/" + strings.Repeat("a", 400)
	text := allText(pdfPages(t, renderPlain(t, doc)))
	if got := strings.Count(text, "a"); got < 400 {
		t.Errorf("only %d of the 400 letters printed", got)
	}
}

func TestBreakLines(t *testing.T) {
	space := func(face) float64 { return 1 }
	f := func(text string, w float64, space bool) frag { return frag{text: text, w: w, space: space} }
	frags := []frag{
		f("aa", 4, false), f("bb", 4, true), f("cc", 3, true), f(",", 1, false), f("dd", 4, true),
	}
	lines := breakLines(frags, 10, space)
	var got []string
	for _, l := range lines {
		var words []string
		for _, fr := range l.frags {
			words = append(words, fr.text)
		}
		got = append(got, strings.Join(words, "|"))
		if l.width > 10 {
			t.Errorf("line %v is %.0f wide", words, l.width)
		}
		if l.frags[0].space {
			t.Errorf("line %v starts with a space", words)
		}
	}
	// "cc," is one word: the comma never starts a line.
	want := []string{"aa|bb", "cc|,|dd"}
	if strings.Join(got, " / ") != strings.Join(want, " / ") {
		t.Errorf("lines = %v, want %v", got, want)
	}
}

func TestClean(t *testing.T) {
	for in, want := range map[string]string{
		"a\nb\tc":    "a b c",
		"Grüße – ok": "Grüße – ok",
		"x😀y":        "xy",
		"5\u00a0min": "5\u00a0min",
	} {
		if got := clean(in); got != want {
			t.Errorf("clean(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestLegacyKeyPoint(t *testing.T) {
	for raw, want := range map[string]struct {
		text    string
		seconds int
	}{
		"12:04 — Claim":   {"Claim", 724},
		"1:02:05 - Claim": {"Claim", 3725},
		"Claim only":      {"Claim only", -1},
	} {
		text, seconds := legacyKeyPoint(raw)
		got := -1
		if seconds != nil {
			got = *seconds
		}
		if text != want.text || got != want.seconds {
			t.Errorf("legacyKeyPoint(%q) = %q, %d; want %q, %d", raw, text, got, want.text, want.seconds)
		}
	}
}
