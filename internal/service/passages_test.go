package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/config"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

func structuredJSON(t *testing.T) json.RawMessage {
	t.Helper()
	at := func(s int) *int { return &s }
	raw, err := json.Marshal(summary.Structured{
		InShort: "An always-on bot is an LLM in a loop with a harness around it: context plus tools.",
		KeyPoints: []summary.KeyPoint{
			{Claim: "Chat becomes an agent by looping.", Detail: "Output goes back in.", Timestamp: at(0)},
			{Claim: "The **harness** is context plus tools.", Detail: "Everything the model sees.", Timestamp: at(52)},
		},
		Chapters: []summary.Chapter{
			{Title: "From chatbot to agent", Timestamp: at(0), Summary: "The core is an LLM."},
			{Title: "The harness", Timestamp: at(52), Summary: "The Harness decides what the model sees on each turn."},
		},
		ActionItems: []string{"**Start in a sandbox.** Then widen."},
	})
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func kinds(ps []Passage) []string {
	out := make([]string, len(ps))
	for i, p := range ps {
		out[i] = p.Kind
	}
	return out
}

func joined(p Passage) string {
	var b strings.Builder
	for _, part := range p.Parts {
		b.WriteString(part.Text)
	}
	return b.String()
}

func marked(p Passage) []string {
	var out []string
	for _, part := range p.Parts {
		if part.Match {
			out = append(out, part.Text)
		}
	}
	return out
}

// A structured summary yields its passages part by part, in reading order,
// each with the timestamp of its part and the term marked as it is written.
func TestExtractPassages_StructuredSummary(t *testing.T) {
	c := storage.SearchContent{Structured: structuredJSON(t), Summary: "ignored while structured"}
	got := extractPassages(c, " HARNESS ", WhereAll, 10)

	if got.MatchedIn != MatchedSummary || got.Total != 3 || got.InSummary != 3 || got.InTranscript != 0 {
		t.Fatalf("matched %q, total %d (summary %d, transcript %d)", got.MatchedIn, got.Total, got.InSummary, got.InTranscript)
	}
	if want := []string{PassageInShort, PassageKeyPoint, PassageChapter}; strings.Join(kinds(got.Passages), ",") != strings.Join(want, ",") {
		t.Fatalf("kinds = %v, want %v", kinds(got.Passages), want)
	}
	inShort, keyPoint, chapter := got.Passages[0], got.Passages[1], got.Passages[2]
	if inShort.Timestamp != nil || !inShort.Exact {
		t.Errorf("in short: timestamp %v, exact %v", inShort.Timestamp, inShort.Exact)
	}
	// The emphasis markers of the summary are not part of a passage.
	if keyPoint.Text != "The harness is context plus tools. Everything the model sees." || keyPoint.Timestamp == nil || *keyPoint.Timestamp != 52 {
		t.Errorf("key point = %q at %v", keyPoint.Text, keyPoint.Timestamp)
	}
	if chapter.Chapter != 2 || chapter.ChapterTitle != "The harness" || *chapter.Timestamp != 52 {
		t.Errorf("chapter = %+v", chapter)
	}
	// The mark keeps the text's own case.
	if m := marked(chapter); len(m) != 1 || m[0] != "Harness" {
		t.Errorf("marked = %v, want [Harness]", m)
	}
	for _, p := range got.Passages {
		if joined(p) != p.Text {
			t.Errorf("parts %q do not add up to text %q", joined(p), p.Text)
		}
	}
}

// A prose summary yields one passage per paragraph that contains the term;
// headings are not passages.
func TestExtractPassages_ProseSummary(t *testing.T) {
	c := storage.SearchContent{Summary: "## The harness\n\nFirst paragraph without it.\n\n- The **harness** matters.\n- More than the model.\n\nLast."}
	got := extractPassages(c, "harness", WhereAll, 10)
	if got.Total != 1 || got.Passages[0].Kind != PassageSummary {
		t.Fatalf("passages = %+v", got.Passages)
	}
	if got.Passages[0].Text != "The harness matters. More than the model." {
		t.Errorf("text = %q", got.Passages[0].Text)
	}
}

func timedSegments(t *testing.T, lines ...string) json.RawMessage {
	t.Helper()
	segs := make([]storage.TranscriptSegment, len(lines))
	for i, line := range lines {
		segs[i] = storage.TranscriptSegment{Start: float64(i * 10), Duration: 10, Text: line}
	}
	raw, err := json.Marshal(segs)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// A timed transcript yields a passage per place the term is said, starting
// at that line's second, with the lines around it for context; a phrase said
// across two caption lines is found, and two occurrences close together are
// one passage.
func TestExtractPassages_TimedTranscript(t *testing.T) {
	filler := "and then we talked about a number of other things for quite a while longer than planned"
	c := storage.SearchContent{Segments: timedSegments(t,
		"welcome to the show",                  // 0
		"so what I call the harness",           // 10
		"is basically the context window plus", // 20
		"every tool you hand the model",        // 30
		filler, filler, filler,                 // 40 50 60
		"Telegram, Slack, email, every channel", // 70
		"plugs into the same harness and that",  // 80
		"harness is what we rewrote twice",      // 90
		filler, filler,                          // 100 110
		"which is why the agent", // 120
		"loop matters",           // 130
	)}

	got := extractPassages(c, "harness", WhereAll, 10)
	if got.MatchedIn != MatchedTranscript || got.Total != 2 {
		t.Fatalf("matched %q, total %d: %+v", got.MatchedIn, got.Total, got.Passages)
	}
	first, second := got.Passages[0], got.Passages[1]
	if *first.Timestamp != 10 || *second.Timestamp != 80 {
		t.Errorf("timestamps = %d, %d; want 10, 80", *first.Timestamp, *second.Timestamp)
	}
	if !strings.Contains(first.Text, "is basically the context window plus every tool") || !strings.HasPrefix(first.Text, "welcome to the show so what I call") {
		t.Errorf("first passage lacks its context: %q", first.Text)
	}
	if first.Ellipsis != "end" || second.Ellipsis != "both" {
		t.Errorf("ellipsis = %q, %q; want end, both", first.Ellipsis, second.Ellipsis)
	}
	// Both occurrences at 80 and 90 are marked in the one passage.
	if m := marked(second); len(m) != 2 {
		t.Errorf("marks in the second passage = %v, want two", m)
	}

	across := extractPassages(c, "agent loop", WhereAll, 10)
	if across.Total != 1 || *across.Passages[0].Timestamp != 120 {
		t.Errorf("phrase across two lines: %+v", across.Passages)
	}
}

// Without timing the passage is a stretch of the plain transcript and has
// no timestamp.
func TestExtractPassages_PlainTranscript(t *testing.T) {
	c := storage.SearchContent{Transcript: "HOST: This week, backups.\nGUEST: A backup you have never restored is a hope, not a backup."}
	got := extractPassages(c, "restored", WhereAll, 10)
	if got.Total != 1 || got.Passages[0].Timestamp != nil || got.Passages[0].Kind != PassageTranscript {
		t.Fatalf("passages = %+v", got.Passages)
	}
	if !strings.Contains(got.Passages[0].Text, "never restored is a hope") {
		t.Errorf("text = %q", got.Passages[0].Text)
	}
}

// where narrows to one origin; the limit caps what is returned, not what is
// counted; a row without the term carries its in-short, flagged as inexact,
// under "all" only.
func TestExtractPassages_WhereLimitAndFallback(t *testing.T) {
	c := storage.SearchContent{
		Structured: structuredJSON(t),
		Segments:   timedSegments(t, "the harness again", "and nothing else"),
	}
	all := extractPassages(c, "harness", WhereAll, 2)
	if all.MatchedIn != MatchedSummaryAndTranscript || all.Total != 4 || len(all.Passages) != 2 {
		t.Errorf("all: matched %q, total %d, returned %d", all.MatchedIn, all.Total, len(all.Passages))
	}
	if only := extractPassages(c, "harness", WhereTranscript, 10); only.Total != 1 || only.Passages[0].Kind != PassageTranscript {
		t.Errorf("transcript only: %+v", only.Passages)
	}
	if only := extractPassages(c, "harness", WhereSummary, 10); only.Total != 3 || only.MatchedIn != MatchedSummary {
		t.Errorf("summary only: total %d, matched %q", only.Total, only.MatchedIn)
	}

	none := extractPassages(c, "kubernetes", WhereAll, 4)
	if none.MatchedIn != MatchedNone || none.Total != 0 || len(none.Passages) != 1 {
		t.Fatalf("no match: %+v", none)
	}
	if p := none.Passages[0]; p.Exact || p.Kind != PassageInShort || len(marked(p)) != 0 {
		t.Errorf("fallback passage = %+v", p)
	}
	if narrowed := extractPassages(c, "kubernetes", WhereSummary, 4); len(narrowed.Passages) != 0 {
		t.Errorf("a fallback passage under where=summary: %+v", narrowed.Passages)
	}
}

// A long summary part is cut to the surroundings of the term at word
// boundaries.
func TestExtractPassages_LongPartIsCutAroundTheTerm(t *testing.T) {
	long := strings.Repeat("lorem ipsum dolor sit amet ", 30) + "the harness holds " + strings.Repeat("consectetur adipiscing elit ", 30)
	got := extractPassages(storage.SearchContent{Summary: long}, "harness", WhereAll, 1)
	p := got.Passages[0]
	if p.Ellipsis != "both" || len([]rune(p.Text)) > 2*snippetRadius+60 {
		t.Errorf("ellipsis %q, length %d", p.Ellipsis, len([]rune(p.Text)))
	}
	if strings.HasPrefix(p.Text, " ") || !strings.Contains(p.Text, "the harness holds") {
		t.Errorf("cut inside a word or lost the term: %q", p.Text)
	}
}

func newDetailedService(f *fakeSearch) *Service {
	return newSearchService(f, &mockEmbedder{embedding: []float32{0.1}},
		config.SearchConfig{DefaultLimit: 10, DefaultThreshold: 0.3})
}

func matchIn(id uuid.UUID, title, channel string, age time.Duration) storage.VideoMatch {
	return storage.VideoMatch{ID: id, Title: title, Channel: channel, Source: storage.SourceYouTube,
		CreatedAt: time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC).Add(-age)}
}

// Without passages the answer is the search as it was, with the counts
// above it, and nothing reads the rows' text.
func TestSearchDetailed_WithoutPassagesReadsNoContent(t *testing.T) {
	a, b, c := uuid.New(), uuid.New(), uuid.New()
	f := &fakeSearch{
		text: []storage.VideoMatch{matchIn(a, "A", "One", 0), matchIn(b, "B", "Two", time.Hour)},
		sem:  []storage.VideoMatch{matchIn(b, "B", "Two", time.Hour), matchIn(c, "C", "Two", 2*time.Hour)},
	}
	answer, err := newDetailedService(f).SearchDetailed(context.Background(), 1, "q", SearchOptions{})
	if err != nil {
		t.Fatalf("SearchDetailed: %v", err)
	}
	if answer.Count != 3 || answer.TotalItems != 3 || answer.ByKeyword != 2 || answer.ByMeaning != 1 || answer.HasMore {
		t.Errorf("answer = %+v", answer)
	}
	if answer.Results[0].ID != b {
		t.Errorf("top = %v, want the row both searches found", answer.Results[0].ID)
	}
	if len(answer.Channels) != 2 || answer.Channels[0] != (storage.ChannelCount{Channel: "Two", Count: 2}) {
		t.Errorf("channels = %+v", answer.Channels)
	}
	if answer.Term != nil || answer.PassagesTotal != 0 || len(f.contentCalls) != 0 || f.gotTerm != "" {
		t.Errorf("a search without passages read content or statistics: term %v, calls %v", answer.Term, f.contentCalls)
	}
	raw, _ := json.Marshal(answer.Results[0])
	for _, field := range []string{`"passages"`, `"matched_in"`, `"thumbnail_url"`} {
		if strings.Contains(string(raw), field) {
			t.Errorf("result without passages carries %s: %s", field, raw)
		}
	}
}

// With passages each result of the page carries its passages and what a row
// shows, the answer carries the term's statistics, and only the page's rows
// are read.
func TestSearchDetailed_PassagesForThePageOnly(t *testing.T) {
	var text []storage.VideoMatch
	content := map[uuid.UUID]storage.SearchContent{}
	read := time.Now()
	for i := 0; i < 25; i++ {
		id := uuid.New()
		text = append(text, matchIn(id, "T", "Chan", time.Duration(i)*time.Hour))
		content[id] = storage.SearchContent{ID: id, Summary: "The harness matters.", ThumbnailURL: "thumb", DurationSeconds: 60, ReadAt: &read}
	}
	f := &fakeSearch{text: text, content: content, occurrences: 37}
	answer, err := newDetailedService(f).SearchDetailed(context.Background(), 1, " harness ", SearchOptions{Limit: 5, Passages: 4, Source: "youtube"})
	if err != nil {
		t.Fatalf("SearchDetailed: %v", err)
	}
	if answer.Count != 5 || answer.TotalItems != 25 || !answer.HasMore {
		t.Fatalf("count %d, total %d, more %v", answer.Count, answer.TotalItems, answer.HasMore)
	}
	first := answer.Results[0]
	if first.MatchedIn != MatchedSummary || first.PassageCount != 1 || len(first.Passages) != 1 || first.ThumbnailURL != "thumb" || first.DurationSeconds != 60 || first.ReadAt == nil {
		t.Errorf("first result = %+v", first)
	}
	if answer.PassagesTotal != 37 || len(f.countedIDs) != 25 {
		t.Errorf("passages total %d over %d rows, want 37 over all 25", answer.PassagesTotal, len(f.countedIDs))
	}
	if answer.Term == nil || f.gotTerm != "harness" || f.gotTermSource != "youtube" {
		t.Errorf("term = %+v, asked %q in %q", answer.Term, f.gotTerm, f.gotTermSource)
	}
	read10 := 0
	for _, call := range f.contentCalls {
		read10 += len(call)
	}
	if len(f.contentCalls) != 1 || read10 != 10 {
		t.Errorf("content read in %d calls for %d rows, want one batch of 10", len(f.contentCalls), read10)
	}

	// The next page continues where the first ended.
	page2, err := newDetailedService(f).SearchDetailed(context.Background(), 1, "harness", SearchOptions{Limit: 5, Offset: 5, Passages: 1})
	if err != nil {
		t.Fatal(err)
	}
	if page2.Count != 5 || page2.Results[0].ID != text[5].ID {
		t.Errorf("page 2 starts at %v, want %v", page2.Results[0].ID, text[5].ID)
	}
}

// where=transcript keeps the rows that have the term in the transcript and
// reads on until the page is full; a row found by meaning alone is out.
func TestSearchDetailed_WhereDropsRowsWithoutThatPassage(t *testing.T) {
	inSummary, inTranscript, byMeaning := uuid.New(), uuid.New(), uuid.New()
	f := &fakeSearch{
		text: []storage.VideoMatch{matchIn(inSummary, "S", "A", 0), matchIn(inTranscript, "T", "A", time.Hour)},
		sem:  []storage.VideoMatch{matchIn(byMeaning, "M", "B", 0)},
		content: map[uuid.UUID]storage.SearchContent{
			inSummary:    {ID: inSummary, Summary: "The harness."},
			inTranscript: {ID: inTranscript, Summary: "Other.", Transcript: "they said harness once"},
			byMeaning:    {ID: byMeaning, Summary: "About agents."},
		},
	}
	svc := newDetailedService(f)
	answer, err := svc.SearchDetailed(context.Background(), 1, "harness", SearchOptions{Passages: 4, Where: WhereTranscript})
	if err != nil {
		t.Fatal(err)
	}
	if answer.Count != 1 || answer.Results[0].ID != inTranscript || answer.Results[0].MatchedIn != MatchedTranscript {
		t.Errorf("results = %+v", answer.Results)
	}

	all, err := svc.SearchDetailed(context.Background(), 1, "harness", SearchOptions{Passages: 4})
	if err != nil {
		t.Fatal(err)
	}
	var meaning *SearchItem
	for i := range all.Results {
		if all.Results[i].ID == byMeaning {
			meaning = &all.Results[i]
		}
	}
	if all.Count != 3 || meaning == nil || meaning.MatchedIn != MatchedNone || meaning.PassageCount != 0 ||
		len(meaning.Passages) != 1 || meaning.Passages[0].Exact {
		t.Errorf("row found by meaning = %+v", meaning)
	}
}

// The channel filter and the newest-first order act on the found rows; the
// channel list stays the one of all of them.
func TestSearchDetailed_ChannelAndSort(t *testing.T) {
	old, mid, recent := uuid.New(), uuid.New(), uuid.New()
	f := &fakeSearch{text: []storage.VideoMatch{
		matchIn(mid, "mid", "A", 2*time.Hour), matchIn(old, "old", "A", 9*time.Hour), matchIn(recent, "new", "B", 0),
	}}
	svc := newDetailedService(f)
	answer, err := svc.SearchDetailed(context.Background(), 1, "q", SearchOptions{Channel: "A", Sort: SortNewest})
	if err != nil {
		t.Fatal(err)
	}
	if answer.TotalItems != 2 || answer.Results[0].ID != mid || answer.Results[1].ID != old {
		t.Errorf("results = %v", answer.Results)
	}
	if len(answer.Channels) != 2 {
		t.Errorf("channels = %+v, want both channels of the unfiltered result", answer.Channels)
	}
	for _, bad := range []SearchOptions{{Sort: "oldest"}, {Where: "title"}} {
		if _, err := svc.SearchDetailed(context.Background(), 1, "q", bad); !errors.Is(err, ErrInvalidQuery) {
			t.Errorf("%+v: %v, want ErrInvalidQuery", bad, err)
		}
	}
}

// The statistics are a convenience: when they fail the results still come.
func TestSearchDetailed_StatisticsFailureKeepsTheResults(t *testing.T) {
	id := uuid.New()
	f := &fakeSearch{
		text:    []storage.VideoMatch{matchIn(id, "T", "A", 0)},
		content: map[uuid.UUID]storage.SearchContent{id: {ID: id, Summary: "harness"}},
		termErr: errors.New("boom"),
	}
	answer, err := newDetailedService(f).SearchDetailed(context.Background(), 1, "harness", SearchOptions{Passages: 2})
	if err != nil || answer.Count != 1 || answer.Term != nil {
		t.Errorf("answer %+v, err %v", answer, err)
	}
}

func TestVideoPassages(t *testing.T) {
	id := uuid.New()
	f := &fakeSearch{content: map[uuid.UUID]storage.SearchContent{
		id: {ID: id, Summary: "The harness.", Transcript: "harness here and, much later on in the same recording after a long stretch of other talk about many unrelated things, the harness again"},
	}}
	svc := newDetailedService(f)
	got, err := svc.VideoPassages(context.Background(), 1, id, "harness", "", 0)
	if err != nil {
		t.Fatalf("VideoPassages: %v", err)
	}
	if got.Total != 3 || got.InSummary != 1 || got.InTranscript != 2 || len(got.Passages) != 3 {
		t.Errorf("passages = %+v", got)
	}
	if _, err := svc.VideoPassages(context.Background(), 1, uuid.New(), "harness", "", 0); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("unknown row: %v, want ErrNotFound", err)
	}
	if _, err := svc.VideoPassages(context.Background(), 1, id, " ", "", 0); !errors.Is(err, ErrInvalidQuery) {
		t.Errorf("empty query: %v, want ErrInvalidQuery", err)
	}
}

func TestListWindowAndReadFilter(t *testing.T) {
	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)

	from, to, err := ListWindow("week", "", "", now)
	if err != nil || to != nil || !from.Equal(now.AddDate(0, 0, -7)) {
		t.Errorf("week: %v, %v, %v", from, to, err)
	}
	if from, _, _ := ListWindow("year", "", "", now); !from.Equal(now.AddDate(0, 0, -365)) {
		t.Errorf("year: %v", from)
	}
	from, to, err = ListWindow("", "2026-11-01", "2026-11-15", now)
	if err != nil || !from.Equal(time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)) || !to.Equal(time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("dates: %v, %v, %v (to is through the end of its day)", from, to, err)
	}
	if _, to, err := ListWindow("", "", "2026-11-15T08:00:00Z", now); err != nil || !to.Equal(time.Date(2026, 11, 15, 8, 0, 0, 0, time.UTC)) {
		t.Errorf("RFC 3339 to: %v, %v", to, err)
	}
	if from, to, err := ListWindow("any", "", "", now); err != nil || from != nil || to != nil {
		t.Errorf("any: %v, %v, %v", from, to, err)
	}
	for _, bad := range [][3]string{{"decade", "", ""}, {"", "yesterday", ""}, {"week", "2026-11-01", ""}} {
		if _, _, err := ListWindow(bad[0], bad[1], bad[2], now); !errors.Is(err, ErrInvalidQuery) {
			t.Errorf("%v: %v, want ErrInvalidQuery", bad, err)
		}
	}

	for in, want := range map[string]string{"": "", "all": "", "unread": "unread", "read": "read"} {
		if got, err := ReadFilter(in); err != nil || got != want {
			t.Errorf("ReadFilter(%q) = %q, %v", in, got, err)
		}
	}
	if _, err := ReadFilter("seen"); !errors.Is(err, ErrInvalidQuery) {
		t.Errorf("ReadFilter(seen): %v", err)
	}
}
