// Package pdf lays a summary out as an A4 document: the reading view's
// typography on paper, with the source's timestamps as links and the
// sections in the outline.
package pdf

import (
	"bytes"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"codeberg.org/go-pdf/fpdf"
	"github.com/meltforce/vimmary/internal/summary"
)

// Document is one summary at one depth with what the export prints around it.
type Document struct {
	Title   string
	Channel string
	Podcast bool
	// URL is the source: the video on YouTube or the episode's page.
	URL string
	// SeekURL, when set, turns a timestamp into a link: it gets the second
	// appended (`https://youtube.com/watch?v=ID&t=`).
	SeekURL         string
	Date            time.Time
	DurationSeconds int
	Topics          []string

	Depth       string // short, medium or long
	ReadMinutes int
	// Structured is the summary laid out; nil for a prose summary, which is
	// Prose as markdown and the key points and action items from the row's
	// metadata.
	Structured        *summary.Structured
	Prose             string
	LegacyKeyPoints   []string
	LegacyActionItems []string

	// How the summary was written, for the colophon.
	Language    string
	Provider    string
	Model       string
	GeneratedAt time.Time
}

// Page geometry in millimetres (A4).
const (
	pageW        = 210.0
	pageH        = 297.0
	marginX      = 28.0
	marginTop    = 24.0
	marginBottom = 26.0
	gutter       = 8.0 // the hanging column of numbers and arrows
)

// Faces.
var (
	fBody      = face{serif, "", 10.5}
	fBodyBold  = face{serif, "B", 10.5}
	fBodyIt    = face{serif, "I", 10.5}
	fLede      = face{serif, "", 13.5}
	fTitle     = face{display, "B", 23}
	fSection   = face{display, "B", 13.5}
	fSub       = face{serif, "B", 11.5}
	fMeta      = face{sans, "", 8.5}
	fMetaBold  = face{sans, "B", 8.5}
	fLabel     = face{sans, "B", 7}
	fStamp     = face{sans, "B", 7.5}
	fCode      = face{sans, "", 9.5}
	fGutterNum = face{sans, "B", 8.5}
)

var depthLabel = map[string]string{"short": "Short", "medium": "Medium", "long": "Long"}

// Render writes the document as a PDF.
func Render(doc Document) ([]byte, error) {
	return render(doc, true)
}

// render sets the document twice: the footer prints the page count, which is
// known only once the text has been set.
func render(doc Document, compress bool) ([]byte, error) {
	_, pages, err := layout(doc, compress, 0)
	if err != nil {
		return nil, err
	}
	out, _, err := layout(doc, compress, pages)
	return out, err
}

func layout(doc Document, compress bool, total int) ([]byte, int, error) {
	f := fpdf.New("P", "mm", "A4", "")
	f.SetCompression(compress)
	if err := registerFonts(f); err != nil {
		return nil, 0, fmt.Errorf("fonts: %w", err)
	}
	f.SetMargins(marginX, marginTop, marginX)
	f.SetAutoPageBreak(false, 0)
	f.SetTitle(clean(doc.Title), true)
	f.SetAuthor(clean(doc.Channel), true)
	f.SetSubject(clean(fmt.Sprintf("%s summary", depthLabel[doc.Depth])), true)
	f.SetKeywords(clean(strings.Join(doc.Topics, ", ")), true)
	f.SetCreator("vimmary", true)
	if lang := langTag(doc.Language); lang != "" {
		f.SetLang(lang)
	}
	if !doc.GeneratedAt.IsZero() {
		f.SetCreationDate(doc.GeneratedAt)
		f.SetModificationDate(doc.GeneratedAt)
	}

	p := &page{pdf: f, left: marginX, width: pageW - 2*marginX, top: marginTop, bottom: pageH - marginBottom}
	f.SetFooterFunc(func() { footer(p, doc, total) })

	p.newPage()
	r := &renderer{page: p, doc: doc}
	r.head()
	if doc.Structured != nil {
		r.structured(doc.Structured)
	} else {
		r.prose()
	}
	r.topics()
	r.colophon()

	pages := f.PageNo()
	var out bytes.Buffer
	if err := f.Output(&out); err != nil {
		return nil, 0, err
	}
	return out.Bytes(), pages, nil
}

var langPattern = regexp.MustCompile(`^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$`)

func langTag(code string) string {
	if code == "same" || !langPattern.MatchString(code) {
		return ""
	}
	return code
}

type renderer struct {
	*page
	doc Document
}

// footer: the title from the second page on, the page and the page count.
func footer(p *page, doc Document, total int) {
	y := pageH - 14
	p.rule(marginX, pageW-marginX, y-4.5, 0.2, colLine)
	no := p.pdf.PageNo()
	count := fmt.Sprintf("%d", no)
	if total > 0 {
		count = fmt.Sprintf("%d / %d", no, total)
	}
	cw := p.measure(fMeta, count)
	p.setText(colMuted)
	p.pdf.Text(pageW-marginX-cw, y, count)
	if no > 1 {
		title := ellipsize(p, fMeta, clean(doc.Title), p.width-cw-8)
		p.setFont(fMeta)
		p.setText(colMuted)
		p.pdf.Text(marginX, y, title)
		return
	}
	p.tracked(marginX, y, "VIMMARY", fLabel, colMuted, 0.35)
}

// ellipsize shortens s with an ellipsis until it fits width.
func ellipsize(p *page, f face, s string, width float64) string {
	if p.measure(f, s) <= width {
		return s
	}
	r := []rune(s)
	for len(r) > 0 && p.measure(f, string(r)+"…") > width {
		r = r[:len(r)-1]
	}
	return strings.TrimSpace(string(r)) + "…"
}

/* ── Head ─────────────────────────────────────────────────────────────── */

func (r *renderer) head() {
	kind := "Video summary"
	if r.doc.Podcast {
		kind = "Podcast summary"
	}
	if d := depthLabel[r.doc.Depth]; d != "" {
		kind += " · " + d
	}
	r.label(strings.ToUpper(kind), colAccent)
	r.y += 3

	r.paragraph([]span{{text: r.doc.Title, face: fTitle, color: colInk}}, block{size: fTitle.size, leading: 1.12})
	r.y += 3

	var meta []string
	if r.doc.Channel != "" {
		meta = append(meta, r.doc.Channel)
	}
	if !r.doc.Date.IsZero() {
		meta = append(meta, r.doc.Date.Format("Jan 2, 2006"))
	}
	if r.doc.DurationSeconds > 0 {
		meta = append(meta, formatLength(r.doc.DurationSeconds))
	}
	if r.doc.ReadMinutes > 0 {
		meta = append(meta, fmt.Sprintf("%d min read", r.doc.ReadMinutes))
	}
	var spans []span
	for i, m := range meta {
		if i > 0 {
			spans = append(spans, span{text: "  ·  ", face: fMeta, color: colMuted})
		}
		f := fMeta
		if i == 0 && r.doc.Channel != "" {
			f = fMetaBold
		}
		spans = append(spans, span{text: m, face: f, color: colMuted})
	}
	if len(spans) > 0 {
		r.paragraph(spans, block{size: fMeta.size, leading: 1.5})
	}
	r.y += 4
	r.rule(r.left, r.left+r.width, r.y, 0.6, colInk)
	r.y += 7
}

// label is the small uppercase line over a block ("IN SHORT").
func (r *renderer) label(text string, c rgb) {
	h := fLabel.size * 1.6 * ptMM
	r.need(h + 8)
	r.tracked(r.left, r.y+h*0.72, text, fLabel, c, 0.32)
	r.y += h
}

// section is a heading that keeps the start of what follows on its page, and
// an entry in the outline.
func (r *renderer) section(title string) {
	r.y += 7
	h := fSection.size * 1.25 * ptMM
	r.need(h + 18)
	r.pdf.Bookmark(clean(title), 0, r.y)
	r.paragraph([]span{{text: title, face: fSection, color: colInk}}, block{size: fSection.size, leading: 1.25})
	r.y += 2
}

/* ── Structured ───────────────────────────────────────────────────────── */

func (r *renderer) structured(s *summary.Structured) {
	if s.InShort != "" {
		r.pdf.Bookmark("In short", 0, r.y)
		r.label("IN SHORT", colAccent)
		r.y += 1.5
		r.paragraph(r.inline(s.InShort, fLede, colInk), block{size: fLede.size, leading: 1.42})
	}

	if len(s.People) > 0 {
		r.y += 7
		r.label("IN THIS CONVERSATION", colMuted)
		r.y += 1
		for _, person := range s.People {
			spans := []span{{text: person.Name, face: fMetaBold, color: colInk}}
			if person.Role != "" {
				spans = append(spans, span{text: "\u00a0\u00a0\u00a0" + person.Role, face: fMeta, color: colMuted})
			}
			r.paragraph(spans, block{size: 9.5, leading: 1.6})
		}
	}

	if len(s.KeyPoints) > 0 {
		r.section("Key points")
		for i, k := range s.KeyPoints {
			spans := append(r.inline(k.Claim, fBodyBold, colInk), r.inline(" "+k.Detail, fBody, colInk2)...)
			spans = append(spans, r.stamp(k.Timestamp)...)
			r.listItem(i, fmt.Sprintf("%d", i+1), spans, i > 0)
		}
	}

	if len(s.Disagreements) > 0 {
		r.section("Where they disagree")
		r.paragraph([]span{{text: "Left open in the episode.", face: fBodyIt, color: colMuted}}, r.body())
		for _, d := range s.Disagreements {
			r.y += 4
			r.need(20)
			r.paragraph(r.inline(d.Question, fSub, colInk), block{size: fSub.size, leading: 1.35})
			for _, pos := range d.Positions {
				r.y += 2
				speaker := []span{{text: pos.Speaker, face: fMetaBold, color: colInk}}
				speaker = append(speaker, r.stamp(pos.Timestamp)...)
				bar := func(top, h float64) { r.bar(r.left+gutter-4.5, top, h, 0.5, colLineStrong) }
				r.paragraph(speaker, block{indent: gutter, size: 9, leading: 1.55, each: bar})
				r.paragraph(r.inline(pos.Position, fBody, colInk2), block{indent: gutter, size: fBody.size, leading: 1.5, each: bar})
			}
		}
	}

	retold := false
	for _, c := range s.Chapters {
		if strings.TrimSpace(c.Summary) != "" {
			retold = true
		}
	}
	if retold {
		title := "Chapter by chapter"
		if r.doc.Podcast {
			title = "Segment by segment"
		}
		r.section(title)
		for i, c := range s.Chapters {
			r.chapter(i, c)
		}
	} else if len(s.Chapters) > 0 {
		r.section("Chapters")
		for i, c := range s.Chapters {
			spans := append(r.inline(c.Title, fBody, colInk2), r.stamp(c.Timestamp)...)
			r.listItem(i, fmt.Sprintf("%02d", i+1), spans, false)
		}
	}

	title := "Things to try"
	if r.doc.Podcast {
		title = "Takeaways"
	}
	r.arrows(title, s.ActionItems)

	if len(s.References) > 0 {
		r.section("Mentioned")
		for _, ref := range s.References {
			spans := r.inline(ref.Text, fBody, colInk2)
			if ref.Kind != "" {
				spans = append(spans, span{text: "\u00a0\u00a0" + strings.ToUpper(ref.Kind), face: fLabel, color: colMuted})
			}
			r.paragraph(spans, block{indent: gutter, size: fBody.size, leading: 1.5,
				first: func(top, h float64) { r.gutterText(top, h, "–", fGutterNum, colMuted) }})
			r.y += 1.2
		}
	}
}

func (r *renderer) body() block { return block{size: fBody.size, leading: 1.5} }

// listItem is a numbered row; rows after the first are parted by a hairline.
func (r *renderer) listItem(i int, number string, spans []span, hairline bool) {
	if hairline {
		r.y += 2.2
		r.need(12)
		r.rule(r.left, r.left+r.width, r.y, 0.2, colLine)
		r.y += 2.2
	} else if i == 0 {
		r.y += 1
	}
	r.paragraph(spans, block{indent: gutter, size: fBody.size, leading: 1.5,
		first: func(top, h float64) { r.gutterText(top, h, number, fGutterNum, colAccent) }})
}

func (r *renderer) gutterText(top, h float64, text string, f face, c rgb) {
	r.setFont(f)
	r.setText(c)
	r.pdf.Text(r.left, block{size: fBody.size, leading: h / (fBody.size * ptMM)}.baseline(top), text)
}

func (r *renderer) arrows(title string, items []string) {
	if len(items) == 0 {
		return
	}
	r.section(title)
	for i, item := range items {
		if i > 0 {
			r.y += 2
		}
		r.paragraph(r.inline(item, fBody, colInk2), block{indent: gutter, size: fBody.size, leading: 1.5,
			first: func(top, h float64) { r.gutterText(top, h, "→", fGutterNum, colAccent) }})
	}
}

func (r *renderer) chapter(i int, c summary.Chapter) {
	r.y += 5
	r.need(24)
	r.pdf.Bookmark(clean(c.Title), 1, r.y)
	head := append(r.inline(c.Title, fSub, colInk), r.stamp(c.Timestamp)...)
	r.paragraph(head, block{indent: gutter, size: fSub.size, leading: 1.35,
		first: func(top, h float64) {
			r.setFont(fGutterNum)
			r.setText(colAccent)
			r.pdf.Text(r.left, block{size: fSub.size, leading: 1.35}.baseline(top), fmt.Sprintf("%02d", i+1))
		}})
	r.y += 1.5
	for j, b := range blocks(c.Summary) {
		if j > 0 {
			r.y += 2.2
		}
		if b.quote {
			r.paragraph(r.inline(b.text, fBodyIt, colInk), block{indent: gutter + 5, size: fBody.size, leading: 1.5,
				each: func(top, h float64) { r.bar(r.left+gutter, top+0.4, h-0.8, 0.7, colAccent) }})
			continue
		}
		r.paragraph(r.inline(b.text, fBody, colInk2), block{indent: gutter, size: fBody.size, leading: 1.5})
	}
}

// stamp is a timestamp after a line of text: a link into the video where the
// source has one, nothing where the summary has no time for it.
func (r *renderer) stamp(seconds *int) []span {
	if seconds == nil || r.doc.SeekURL == "" {
		return nil
	}
	return []span{{
		text:  "\u00a0\u00a0" + formatClock(*seconds),
		face:  fStamp,
		color: colAccent,
		link:  fmt.Sprintf("%s%d", r.doc.SeekURL, *seconds),
	}}
}

/* ── Prose ────────────────────────────────────────────────────────────── */

func (r *renderer) prose() {
	r.markdown(r.doc.Prose)
	if len(r.doc.LegacyKeyPoints) > 0 {
		r.section("Key points")
		for i, raw := range r.doc.LegacyKeyPoints {
			text, seconds := legacyKeyPoint(raw)
			spans := append(r.inline(text, fBody, colInk2), r.stamp(seconds)...)
			r.listItem(i, fmt.Sprintf("%d", i+1), spans, i > 0)
		}
	}
	r.arrows("Things to try", r.doc.LegacyActionItems)
}

/* ── Foot ─────────────────────────────────────────────────────────────── */

func (r *renderer) topics() {
	if len(r.doc.Topics) == 0 {
		return
	}
	r.y += 8
	r.label("TOPICS", colMuted)
	r.y += 0.5
	r.paragraph([]span{{text: strings.Join(r.doc.Topics, "  ·  "), face: fMeta, color: colInk2}}, block{size: 9, leading: 1.55})
}

// colophon: where the summary comes from and how it was written.
func (r *renderer) colophon() {
	r.y += 8
	r.need(18)
	r.rule(r.left, r.left+r.width, r.y, 0.2, colLineStrong)
	r.y += 3
	row := func(label string, value []span) {
		spans := append([]span{{text: label + "\u00a0\u00a0", face: fMetaBold, color: colMuted}}, value...)
		r.paragraph(spans, block{size: fMeta.size, leading: 1.6})
	}
	if r.doc.URL != "" {
		row("Source", []span{{text: r.doc.URL, face: fMeta, color: colAccent, link: r.doc.URL}})
	}
	if gen := generation(r.doc); gen != "" {
		row("Summary", []span{{text: gen, face: fMeta, color: colMuted}})
	}
}

// generation is the reading view's line under a summary:
// `Medium · English · claude · claude-sonnet-5-5 · Dec 1, 2026`.
func generation(doc Document) string {
	var parts []string
	for _, p := range []string{depthLabel[doc.Depth], languageName(doc.Language), doc.Provider, doc.Model} {
		if p != "" {
			parts = append(parts, p)
		}
	}
	if !doc.GeneratedAt.IsZero() && doc.GeneratedAt.Year() > 1 {
		parts = append(parts, doc.GeneratedAt.UTC().Format("Jan 2, 2006"))
	}
	return strings.Join(parts, " · ")
}

var languages = map[string]string{
	"en": "English", "de": "German", "fr": "French", "es": "Spanish",
	"it": "Italian", "nl": "Dutch", "pt": "Portuguese",
}

func languageName(code string) string {
	if code == "" || code == "same" {
		return ""
	}
	base := strings.ToLower(strings.SplitN(code, "-", 2)[0])
	if name, ok := languages[base]; ok {
		return name
	}
	return code
}

/* ── Text helpers ─────────────────────────────────────────────────────── */

var inlinePattern = regexp.MustCompile("\\*\\*(.+?)\\*\\*|`([^`]+)`")

// inline is the markup a structured summary field may carry: **bold** and
// `code`, as the reading view reads it. Anything else is text.
func (r *renderer) inline(text string, base face, c rgb) []span {
	var out []span
	at := 0
	for _, m := range inlinePattern.FindAllStringSubmatchIndex(text, -1) {
		if m[0] > at {
			out = append(out, span{text: text[at:m[0]], face: base, color: c})
		}
		if m[2] >= 0 {
			bold := base
			bold.style = "B"
			if base.family == display {
				bold.family = display
			}
			out = append(out, span{text: text[m[2]:m[3]], face: bold, color: c})
		} else {
			out = append(out, span{text: text[m[4]:m[5]], face: face{sans, "", base.size * 0.9}, color: c})
		}
		at = m[1]
	}
	if at < len(text) {
		out = append(out, span{text: text[at:], face: base, color: c})
	}
	return out
}

type textBlock struct {
	text  string
	quote bool
}

// blocks is a chapter summary as paragraphs; a paragraph whose lines all
// start with ">" is a quote.
func blocks(source string) []textBlock {
	var out []textBlock
	for _, chunk := range regexp.MustCompile(`\n\s*\n`).Split(source, -1) {
		chunk = strings.TrimSpace(chunk)
		if chunk == "" {
			continue
		}
		lines := strings.Split(chunk, "\n")
		quote := true
		for _, l := range lines {
			if !strings.HasPrefix(strings.TrimSpace(l), ">") {
				quote = false
			}
		}
		if quote {
			for i, l := range lines {
				l = strings.TrimPrefix(strings.TrimSpace(l), ">")
				lines[i] = strings.TrimPrefix(l, " ")
			}
		}
		out = append(out, textBlock{text: strings.Join(lines, " "), quote: quote})
	}
	return out
}

var legacyStamp = regexp.MustCompile(`(?s)^\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[—–-]?\s*(.+)`)

// legacyKeyPoint splits a leading `12:04 — ` off a prose summary's key point.
func legacyKeyPoint(raw string) (string, *int) {
	m := legacyStamp.FindStringSubmatch(raw)
	if m == nil {
		return strings.TrimSpace(raw), nil
	}
	var parts []int
	for _, p := range strings.Split(m[1], ":") {
		n, _ := strconv.Atoi(p) // digits only, by the pattern
		parts = append(parts, n)
	}
	seconds := parts[0]*60 + parts[1]
	if len(parts) == 3 {
		seconds = parts[0]*3600 + parts[1]*60 + parts[2]
	}
	return strings.TrimSpace(m[2]), &seconds
}

// formatClock is `7:16` or `1:02:05`.
func formatClock(seconds int) string {
	s := max(0, seconds)
	h, m, sec := s/3600, s%3600/60, s%60
	if h > 0 {
		return fmt.Sprintf("%d:%02d:%02d", h, m, sec)
	}
	return fmt.Sprintf("%d:%02d", m, sec)
}

// formatLength is `7 min` or `1 h 12 min`.
func formatLength(seconds int) string {
	minutes := max(1, (seconds+30)/60)
	if minutes < 60 {
		return fmt.Sprintf("%d min", minutes)
	}
	h, m := minutes/60, minutes%60
	if m == 0 {
		return fmt.Sprintf("%d h", h)
	}
	return fmt.Sprintf("%d h %d min", h, m)
}
