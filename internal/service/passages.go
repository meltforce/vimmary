package service

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode"

	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

// Passage kinds: which part of a row a passage was cut from.
const (
	PassageInShort    = "in_short"
	PassageKeyPoint   = "key_point"
	PassageChapter    = "chapter"
	PassageActionItem = "action_item"
	PassageSummary    = "summary" // a paragraph of a prose summary
	PassageTranscript = "transcript"
)

// Where a search may look for passages.
const (
	WhereAll        = "all"
	WhereSummary    = "summary"
	WhereTranscript = "transcript"
)

// PassagePart is a run of a passage's text that is, or is not, the search
// term. The parts in order are the passage; a client marks the matching ones.
type PassagePart struct {
	Text  string `json:"text"`
	Match bool   `json:"match,omitempty"`
}

// Passage is one place in a row where the search term stands: a part of the
// summary or a stretch of the transcript, cut down to the surroundings of
// the term.
type Passage struct {
	Kind string `json:"kind"`
	// Chapter is the 1-based number of the chapter and ChapterTitle its
	// title, for kind "chapter".
	Chapter      int    `json:"chapter,omitempty"`
	ChapterTitle string `json:"chapter_title,omitempty"`
	// Text is the passage in one piece; Parts is the same text split
	// around the term.
	Text  string        `json:"text"`
	Parts []PassagePart `json:"parts"`
	// Timestamp is seconds into the source: of the summary part where the
	// summary carries one, of the transcript line where the transcript is
	// timed. Nil otherwise.
	Timestamp *int `json:"timestamp"`
	// Exact is false for the one passage a row gets that does not contain
	// the term: a hit by meaning, or by title, channel or topic alone.
	Exact bool `json:"exact"`
	// Ellipsis says the passage starts ("start"), ends ("end") or both
	// ("both") inside a longer text.
	Ellipsis string `json:"ellipsis,omitempty"`
}

// snippetRadius is how much text is kept on each side of the term when a
// summary part is longer than a passage should be, in runes.
const snippetRadius = 140

// transcriptContext is how much transcript a passage carries around the
// term, in runes: enough for the sentence it is said in.
const transcriptContext = 90

// foldRunes lower-cases text rune by rune, so an index into the result is an
// index into the original. strings.ToLower can change the length.
func foldRunes(text string) []rune {
	runes := []rune(text)
	for i, r := range runes {
		runes[i] = unicode.ToLower(r)
	}
	return runes
}

// findTerm returns the start indices (in runes) of the non-overlapping
// occurrences of term in text, both already folded.
func findTerm(text, term []rune) []int {
	if len(term) == 0 || len(term) > len(text) {
		return nil
	}
	var at []int
	for i := 0; i+len(term) <= len(text); i++ {
		match := true
		for j := range term {
			if text[i+j] != term[j] {
				match = false
				break
			}
		}
		if match {
			at = append(at, i)
			i += len(term) - 1
		}
	}
	return at
}

// splitParts cuts runes[from:to] around the occurrences of a term of the
// given length that lie inside it.
func splitParts(runes []rune, from, to int, starts []int, termLen int) []PassagePart {
	var parts []PassagePart
	pos := from
	for _, s := range starts {
		if s < from || s+termLen > to {
			continue
		}
		if s > pos {
			parts = append(parts, PassagePart{Text: string(runes[pos:s])})
		}
		parts = append(parts, PassagePart{Text: string(runes[s : s+termLen]), Match: true})
		pos = s + termLen
	}
	if pos < to {
		parts = append(parts, PassagePart{Text: string(runes[pos:to])})
	}
	return parts
}

// wordStart and wordEnd move a cut to the nearest word boundary outward, so
// a snippet does not begin or end inside a word.
func wordStart(runes []rune, i int) int {
	for i > 0 && !unicode.IsSpace(runes[i-1]) {
		i--
	}
	return i
}

func wordEnd(runes []rune, i int) int {
	for i < len(runes) && !unicode.IsSpace(runes[i]) {
		i++
	}
	return i
}

func ellipsis(start, end bool) string {
	switch {
	case start && end:
		return "both"
	case start:
		return "start"
	case end:
		return "end"
	}
	return ""
}

// passageFrom makes one passage of a summary part if it contains the term:
// the whole part where it is short, otherwise the surroundings of the first
// occurrence.
func passageFrom(text string, term []rune, base Passage) (Passage, bool) {
	text = strings.TrimSpace(text)
	runes := []rune(text)
	starts := findTerm(foldRunes(text), term)
	if len(starts) == 0 {
		return Passage{}, false
	}
	from, to := 0, len(runes)
	if len(runes) > 2*snippetRadius+len(term)+40 {
		from = wordStart(runes, max(0, starts[0]-snippetRadius))
		to = wordEnd(runes, min(len(runes), starts[0]+len(term)+snippetRadius))
	}
	p := base
	p.Parts = splitParts(runes, from, to, starts, len(term))
	p.Text = string(runes[from:to])
	p.Exact = true
	p.Ellipsis = ellipsis(from > 0, to < len(runes))
	return p, true
}

// inlineMarkup removes the emphasis a summary field may carry, so the stars
// are not part of a passage.
var inlineMarkup = strings.NewReplacer("**", "", "`", "")

// summaryPassages cuts the passages of a row's summary: of its structured
// parts in reading order where it has them, of its paragraphs otherwise.
func summaryPassages(c storage.SearchContent, term []rune) []Passage {
	var st summary.Structured
	if len(c.Structured) > 0 && json.Unmarshal(c.Structured, &st) == nil && st.InShort != "" {
		var out []Passage
		add := func(text string, base Passage) {
			if p, ok := passageFrom(inlineMarkup.Replace(text), term, base); ok {
				out = append(out, p)
			}
		}
		add(st.InShort, Passage{Kind: PassageInShort})
		for _, k := range st.KeyPoints {
			add(k.Claim+" "+k.Detail, Passage{Kind: PassageKeyPoint, Timestamp: k.Timestamp})
		}
		for i, ch := range st.Chapters {
			base := Passage{Kind: PassageChapter, Chapter: i + 1, ChapterTitle: ch.Title, Timestamp: ch.Timestamp}
			body := ch.Summary
			if strings.TrimSpace(body) == "" {
				// The short depth lists a chapter by title only.
				body = ch.Title
			}
			add(body, base)
		}
		for _, a := range st.ActionItems {
			add(a, Passage{Kind: PassageActionItem})
		}
		return out
	}

	var out []Passage
	for _, para := range strings.Split(c.Summary, "\n\n") {
		// A heading is scaffolding, and a list reads as one paragraph.
		var lines []string
		for _, line := range strings.Split(para, "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			line = strings.TrimLeft(line, "-*> ")
			lines = append(lines, line)
		}
		if p, ok := passageFrom(inlineMarkup.Replace(strings.Join(lines, " ")), term, Passage{Kind: PassageSummary}); ok {
			out = append(out, p)
		}
	}
	return out
}

// transcriptPassages cuts the passages of a row's transcript. With timing
// each passage starts at the line the term is said in and carries that
// line's second; without, it is a stretch of the plain text and has no
// timestamp. Occurrences that fall inside the passage before them do not
// start one of their own.
func transcriptPassages(c storage.SearchContent, term []rune) []Passage {
	var segments []storage.TranscriptSegment
	if len(c.Segments) > 2 {
		_ = json.Unmarshal(c.Segments, &segments)
	}
	if len(segments) == 0 {
		return plainPassages(c.Transcript, term)
	}

	// The lines joined by single spaces, with the offset each begins at, so
	// a phrase said across two caption lines is still found.
	var joined []rune
	offsets := make([]int, len(segments))
	for i, seg := range segments {
		if i > 0 {
			joined = append(joined, ' ')
		}
		offsets[i] = len(joined)
		joined = append(joined, []rune(strings.TrimSpace(seg.Text))...)
	}
	starts := findTerm(foldRunes(string(joined)), term)

	lineOf := func(offset int) int {
		lo, hi, best := 0, len(offsets)-1, 0
		for lo <= hi {
			mid := (lo + hi) / 2
			if offsets[mid] <= offset {
				best, lo = mid, mid+1
			} else {
				hi = mid - 1
			}
		}
		return best
	}
	end := func(line int) int {
		if line+1 < len(offsets) {
			return offsets[line+1] - 1
		}
		return len(joined)
	}

	var out []Passage
	covered := -1
	for _, s := range starts {
		if s < covered {
			continue
		}
		first := lineOf(s)
		last := lineOf(s + len(term) - 1)
		// Whole lines around the term until there is enough to read.
		from, to := first, last
		for from > 0 && s-offsets[from] < transcriptContext {
			from--
		}
		for to < len(segments)-1 && end(to)-(s+len(term)) < transcriptContext {
			to++
		}
		ts := int(segments[first].Start)
		out = append(out, Passage{
			Kind:      PassageTranscript,
			Text:      string(joined[offsets[from]:end(to)]),
			Parts:     splitParts(joined, offsets[from], end(to), starts, len(term)),
			Timestamp: &ts,
			Exact:     true,
			Ellipsis:  ellipsis(from > 0, to < len(segments)-1),
		})
		covered = end(to)
	}
	return out
}

func plainPassages(transcript string, term []rune) []Passage {
	runes := []rune(strings.Join(strings.Fields(transcript), " "))
	starts := findTerm(foldRunes(string(runes)), term)
	var out []Passage
	covered := -1
	for _, s := range starts {
		if s < covered {
			continue
		}
		from := wordStart(runes, max(0, s-transcriptContext))
		to := wordEnd(runes, min(len(runes), s+len(term)+transcriptContext))
		out = append(out, Passage{
			Kind:     PassageTranscript,
			Text:     string(runes[from:to]),
			Parts:    splitParts(runes, from, to, starts, len(term)),
			Exact:    true,
			Ellipsis: ellipsis(from > 0, to < len(runes)),
		})
		covered = to
	}
	return out
}

// fallbackPassage is what a row shows when nothing in it contains the term:
// what it says in short, or the first paragraph of a prose summary.
func fallbackPassage(c storage.SearchContent) (Passage, bool) {
	var st summary.Structured
	if len(c.Structured) > 0 && json.Unmarshal(c.Structured, &st) == nil && st.InShort != "" {
		text := strings.TrimSpace(st.InShort)
		return Passage{Kind: PassageInShort, Text: text, Parts: []PassagePart{{Text: text}}}, true
	}
	for _, para := range strings.Split(c.Summary, "\n\n") {
		para = strings.TrimSpace(para)
		if para == "" || strings.HasPrefix(para, "#") {
			continue
		}
		runes := []rune(inlineMarkup.Replace(strings.Join(strings.Fields(para), " ")))
		to := len(runes)
		if to > 2*snippetRadius {
			to = wordEnd(runes, 2*snippetRadius)
		}
		text := string(runes[:to])
		return Passage{Kind: PassageSummary, Text: text, Parts: []PassagePart{{Text: text}}, Ellipsis: ellipsis(false, to < len(runes))}, true
	}
	return Passage{}, false
}

// Values of ItemPassages.MatchedIn.
const (
	MatchedSummaryAndTranscript = "summary+transcript"
	MatchedSummary              = "summary"
	MatchedTranscript           = "transcript"
	// MatchedNone: no passage contains the term. The row was found by
	// meaning, or by its title, channel or a topic.
	MatchedNone = "none"
)

// ItemPassages are the passages of one row for one query.
type ItemPassages struct {
	MatchedIn string
	// Total counts every passage the row has for the query and the place
	// asked for; Passages holds the first of them.
	Total        int
	InSummary    int
	InTranscript int
	Passages     []Passage
}

// extractPassages cuts the passages of one row: the summary's first, in
// reading order, then the transcript's in the order they are said. where
// narrows them to one of the two; limit caps how many are returned, not how
// many are counted.
func extractPassages(c storage.SearchContent, query, where string, limit int) ItemPassages {
	term := foldRunes(strings.TrimSpace(query))
	var fromSummary, fromTranscript []Passage
	if len(term) > 0 {
		if where != WhereTranscript {
			fromSummary = summaryPassages(c, term)
		}
		if where != WhereSummary {
			fromTranscript = transcriptPassages(c, term)
		}
	}
	item := ItemPassages{InSummary: len(fromSummary), InTranscript: len(fromTranscript)}
	switch {
	case len(fromSummary) > 0 && len(fromTranscript) > 0:
		item.MatchedIn = MatchedSummaryAndTranscript
	case len(fromSummary) > 0:
		item.MatchedIn = MatchedSummary
	case len(fromTranscript) > 0:
		item.MatchedIn = MatchedTranscript
	default:
		item.MatchedIn = MatchedNone
	}
	all := append(fromSummary, fromTranscript...)
	item.Total = len(all)
	if len(all) == 0 && where == WhereAll {
		if p, ok := fallbackPassage(c); ok {
			all = []Passage{p}
		}
	}
	if limit > 0 && len(all) > limit {
		all = all[:limit]
	}
	if all == nil {
		all = []Passage{}
	}
	item.Passages = all
	return item
}

// parseWhere reads the "matched in" choice of a search; empty is all.
func parseWhere(where string) (string, error) {
	switch where {
	case "", WhereAll:
		return WhereAll, nil
	case WhereSummary, WhereTranscript:
		return where, nil
	}
	return "", fmt.Errorf("%w: where %q (all, summary or transcript)", ErrInvalidQuery, where)
}
