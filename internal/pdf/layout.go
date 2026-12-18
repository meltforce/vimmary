package pdf

import (
	"strings"
	"unicode"

	"codeberg.org/go-pdf/fpdf"
)

// ptMM converts a font size in points into millimetres, the page's unit.
const ptMM = 25.4 / 72

type rgb struct{ r, g, b int }

// The light tokens of vimmary.css: paper is white whatever the theme.
var (
	colInk        = rgb{0x1a, 0x19, 0x17}
	colInk2       = rgb{0x33, 0x31, 0x2d}
	colMuted      = rgb{0x5f, 0x5d, 0x57}
	colAccent     = rgb{0xc4, 0x32, 0x1a}
	colLine       = rgb{0xe2, 0xe0, 0xd9}
	colLineStrong = rgb{0xd5, 0xd2, 0xc9}
)

type face struct {
	family, style string
	size          float64 // points
}

// span is a run of text in one face and colour, optionally a link.
type span struct {
	text  string
	face  face
	color rgb
	link  string
}

// frag is an unbreakable piece of a line: a word, or the part of one that a
// change of face starts (`**bold**,` is two). space says whether a space comes
// before it; a line breaks only there.
type frag struct {
	text  string
	face  face
	color rgb
	link  string
	w     float64
	space bool
}

type line struct {
	frags []frag
	width float64
}

// isBreak is a space a line may break at. The non-breaking spaces are glyphs.
func isBreak(r rune) bool {
	return unicode.IsSpace(r) && r != '\u00a0' && r != '\u202f' && r != '\u2007'
}

// breakLines sets frags into lines no wider than width, breaking only before
// a fragment with a space. A word wider than the line has been cut before it
// gets here (fragments), so a line is only ever too wide when a single piece
// glued to its neighbours is, and then it stands alone.
func breakLines(frags []frag, width float64, spaceW func(face) float64) []line {
	var lines []line
	var cur line
	i := 0
	for i < len(frags) {
		// A word: this fragment and those glued to it.
		j := i + 1
		w := frags[i].w
		for j < len(frags) && !frags[j].space {
			w += frags[j].w
			j++
		}
		gap := 0.0
		if len(cur.frags) > 0 && frags[i].space {
			gap = spaceW(frags[i].face)
		}
		if len(cur.frags) > 0 && cur.width+gap+w > width {
			lines = append(lines, cur)
			cur = line{}
			gap = 0
		}
		for k := i; k < j; k++ {
			f := frags[k]
			if k == i && len(cur.frags) == 0 {
				f.space = false
			}
			cur.frags = append(cur.frags, f)
		}
		cur.width += gap + w
		i = j
	}
	if len(cur.frags) > 0 {
		lines = append(lines, cur)
	}
	return lines
}

// page is the drawing state of the document being written.
type page struct {
	pdf         *fpdf.Fpdf
	y           float64
	left, width float64 // the text column
	top, bottom float64 // where text starts and stops on a page
}

func (p *page) setFont(f face) {
	style := f.style
	if style == "BI" {
		style = "B"
	}
	p.pdf.SetFont(f.family, style, f.size)
}

func (p *page) setText(c rgb) { p.pdf.SetTextColor(c.r, c.g, c.b) }

func (p *page) measure(f face, s string) float64 {
	p.setFont(f)
	return p.pdf.GetStringWidth(s)
}

func (p *page) spaceWidth(f face) float64 { return p.measure(f, " ") }

// need starts a new page unless h fits above the bottom margin.
func (p *page) need(h float64) {
	if p.y+h > p.bottom {
		p.newPage()
	}
}

func (p *page) newPage() {
	p.pdf.AddPage()
	p.y = p.top
}

// fragments splits spans into words and measures them. A word wider than
// width is cut by characters so that it fits.
func (p *page) fragments(spans []span, width float64) []frag {
	var out []frag
	pending := false
	for _, s := range spans {
		text := clean(s.text)
		var word strings.Builder
		flush := func() {
			if word.Len() == 0 {
				return
			}
			out = append(out, p.cut(frag{
				text:  word.String(),
				face:  s.face,
				color: s.color,
				link:  s.link,
				space: pending && len(out) > 0,
			}, width)...)
			word.Reset()
			pending = false
		}
		for _, r := range text {
			if isBreak(r) {
				flush()
				pending = true
				continue
			}
			word.WriteRune(r)
		}
		flush()
	}
	return out
}

// cut measures f and, where it is wider than width, cuts it into pieces that
// are not; the pieces after the first start a line of their own.
func (p *page) cut(f frag, width float64) []frag {
	f.w = p.measure(f.face, f.text)
	if f.w <= width {
		return []frag{f}
	}
	var out []frag
	var piece []rune
	for _, r := range f.text {
		next := string(append(piece, r))
		if len(piece) > 0 && p.measure(f.face, next) > width {
			g := f
			g.text = string(piece)
			g.w = p.measure(f.face, g.text)
			g.space = f.space || len(out) > 0
			out = append(out, g)
			piece = piece[:0]
		}
		piece = append(piece, r)
	}
	g := f
	g.text = string(piece)
	g.w = p.measure(f.face, g.text)
	g.space = len(out) > 0
	return append(out, g)
}

// block is how a paragraph is set.
type block struct {
	indent  float64 // from the column's left edge
	size    float64 // the main size, which sets line height and baseline
	leading float64 // line height as a multiple of size
	// first draws in the gutter beside the first line (a number, an arrow);
	// each beside every line (a quote's bar). Both get the line's top and
	// height on the page it lands on.
	first func(top, h float64)
	each  func(top, h float64)
}

func (b block) lineHeight() float64 { return b.size * b.leading * ptMM }

// baseline is where text sits in a line that starts at top.
func (b block) baseline(top float64) float64 {
	h := b.lineHeight()
	capHeight := 0.68 * b.size * ptMM
	return top + h/2 + capHeight/2
}

// paragraph sets spans as lines of the column, breaking pages between lines.
// It keeps at least two lines of a paragraph together at a page's foot and
// at its head.
func (p *page) paragraph(spans []span, b block) {
	x := p.left + b.indent
	width := p.width - b.indent
	lines := breakLines(p.fragments(spans, width), width, p.spaceWidth)
	h := b.lineHeight()
	for i, ln := range lines {
		need := h
		if len(lines) > 1 && (i == 0 || i == len(lines)-2) {
			need = 2 * h
		}
		p.need(need)
		top := p.y
		if i == 0 && b.first != nil {
			b.first(top, h)
		}
		if b.each != nil {
			b.each(top, h)
		}
		p.drawLine(x, top, h, b.baseline(top), ln)
		p.y += h
	}
}

func (p *page) drawLine(x, top, h, baseline float64, ln line) {
	for i, f := range ln.frags {
		if f.space && i > 0 {
			x += p.spaceWidth(f.face)
		}
		p.setFont(f.face)
		p.setText(f.color)
		p.pdf.Text(x, baseline, f.text)
		if f.link != "" {
			p.pdf.LinkString(x, top, f.w, h, f.link)
		}
		x += f.w
	}
}

// tracked draws s with extra space between its letters, for the small
// uppercase labels, and returns its width.
func (p *page) tracked(x, baseline float64, s string, f face, c rgb, tracking float64) float64 {
	p.setFont(f)
	p.setText(c)
	start := x
	for _, r := range clean(s) {
		ch := string(r)
		p.pdf.Text(x, baseline, ch)
		x += p.pdf.GetStringWidth(ch) + tracking
	}
	return x - start - tracking
}

func (p *page) rule(x1, x2, y, width float64, c rgb) {
	p.pdf.SetDrawColor(c.r, c.g, c.b)
	p.pdf.SetLineWidth(width)
	p.pdf.Line(x1, y, x2, y)
}

func (p *page) bar(x, top, h, width float64, c rgb) {
	p.pdf.SetFillColor(c.r, c.g, c.b)
	p.pdf.Rect(x, top, width, h, "F")
}
