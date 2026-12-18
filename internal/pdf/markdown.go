package pdf

import (
	"fmt"
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
)

// markdown sets a prose summary: the markdown the model wrote, with headings,
// lists, quotes and inline emphasis. Raw HTML is left out.
func (r *renderer) markdown(source string) {
	src := []byte(source)
	doc := goldmark.New().Parser().Parse(text.NewReader(src))
	first := true
	for n := doc.FirstChild(); n != nil; n = n.NextSibling() {
		r.mdBlock(n, src, 0, &first)
	}
}

func (r *renderer) mdBlock(n ast.Node, src []byte, indent float64, first *bool) {
	space := func(mm float64) {
		if !*first {
			r.y += mm
		}
		*first = false
	}
	switch n := n.(type) {
	case *ast.Heading:
		if n.Level <= 2 {
			title := plainText(n, src)
			if *first {
				r.need(18)
				r.pdf.Bookmark(clean(title), 0, r.y)
				r.paragraph(r.mdInline(n, src, fSection, colInk), block{indent: indent, size: fSection.size, leading: 1.25})
				r.y += 2
				*first = false
				return
			}
			r.section(title)
			return
		}
		space(5)
		r.need(16)
		r.paragraph(r.mdInline(n, src, fSub, colInk), block{indent: indent, size: fSub.size, leading: 1.35})
		r.y += 1
	case *ast.Paragraph, *ast.TextBlock:
		space(2.6)
		r.paragraph(r.mdInline(n, src, fBody, colInk2), block{indent: indent, size: fBody.size, leading: 1.5})
	case *ast.Blockquote:
		space(2.6)
		start := true
		for c := n.FirstChild(); c != nil; c = c.NextSibling() {
			if !start {
				r.y += 2
			}
			start = false
			r.paragraph(r.mdInline(c, src, fBodyIt, colInk), block{indent: indent + 5, size: fBody.size, leading: 1.5,
				each: func(top, h float64) { r.bar(r.left+indent, top+0.4, h-0.8, 0.7, colAccent) }})
		}
	case *ast.List:
		space(2.6)
		number := n.Start
		for item := n.FirstChild(); item != nil; item = item.NextSibling() {
			marker := "•"
			color := colMuted
			if n.IsOrdered() {
				marker = fmt.Sprintf("%d.", number)
				color = colAccent
				number++
			}
			r.mdListItem(item, src, indent, marker, color)
			if item.NextSibling() != nil {
				r.y += 1.4
			}
		}
	case *ast.FencedCodeBlock, *ast.CodeBlock:
		space(2.6)
		lines := n.Lines()
		for i := 0; i < lines.Len(); i++ {
			seg := lines.At(i)
			l := strings.TrimRight(string(seg.Value(src)), "\n")
			r.paragraph([]span{{text: l, face: fCode, color: colInk2}}, block{indent: indent + 5, size: fCode.size, leading: 1.45})
		}
	case *ast.ThematicBreak:
		space(4)
		r.need(4)
		r.rule(r.left+indent, r.left+r.width, r.y, 0.2, colLine)
		r.y += 2
	}
}

// mdListItem sets an item's first block beside its marker and the rest
// (more paragraphs, a nested list) under it.
func (r *renderer) mdListItem(item ast.Node, src []byte, indent float64, marker string, color rgb) {
	inner := indent + gutter
	markerDrawn := false
	for c := item.FirstChild(); c != nil; c = c.NextSibling() {
		switch c.(type) {
		case *ast.Paragraph, *ast.TextBlock:
			b := block{indent: inner, size: fBody.size, leading: 1.5}
			if !markerDrawn {
				b.first = func(top, h float64) {
					r.setFont(fGutterNum)
					r.setText(color)
					r.pdf.Text(r.left+indent, b.baseline(top), marker)
				}
				markerDrawn = true
			} else {
				r.y += 1.6
			}
			r.paragraph(r.mdInline(c, src, fBody, colInk2), b)
		default:
			first := false
			r.mdBlock(c, src, inner, &first)
		}
	}
}

// mdInline is a block's inline content as spans: emphasis as italic, strong
// as semibold, code in the sans face, links as links.
func (r *renderer) mdInline(n ast.Node, src []byte, base face, c rgb) []span {
	var out []span
	var walk func(n ast.Node, f face, link string)
	walk = func(n ast.Node, f face, link string) {
		for c := n.FirstChild(); c != nil; c = c.NextSibling() {
			switch c := c.(type) {
			case *ast.Text:
				t := string(c.Segment.Value(src))
				if c.SoftLineBreak() || c.HardLineBreak() {
					t += " "
				}
				out = append(out, r.styled(t, f, link))
			case *ast.String:
				out = append(out, r.styled(string(c.Value), f, link))
			case *ast.CodeSpan:
				out = append(out, span{text: plainText(c, src), face: face{sans, "", f.size * 0.9}, color: colInk2, link: link})
			case *ast.Emphasis:
				g := f
				if c.Level >= 2 {
					g.style = "B"
				} else if g.family == serif && g.style == "" {
					g.style = "I"
				}
				walk(c, g, link)
			case *ast.Link:
				walk(c, f, string(c.Destination))
			case *ast.AutoLink:
				url := string(c.URL(src))
				out = append(out, span{text: string(c.Label(src)), face: f, color: colAccent, link: url})
			case *ast.Image:
				walk(c, f, link)
			case *ast.RawHTML:
			default:
				walk(c, f, link)
			}
		}
	}
	walk(n, base, "")
	for i := range out {
		if out[i].color == (rgb{}) {
			out[i].color = c
		}
	}
	return out
}

func (r *renderer) styled(t string, f face, link string) span {
	s := span{text: t, face: f, link: link}
	if link != "" {
		s.color = colAccent
	}
	return s
}

// plainText is the text of a node and its children without markup.
func plainText(n ast.Node, src []byte) string {
	var b strings.Builder
	_ = ast.Walk(n, func(c ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		switch c := c.(type) {
		case *ast.Text:
			b.Write(c.Segment.Value(src))
			if c.SoftLineBreak() {
				b.WriteByte(' ')
			}
		case *ast.String:
			b.Write(c.Value)
		}
		return ast.WalkContinue, nil
	})
	return b.String()
}
