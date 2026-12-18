package pdf

import (
	"embed"
	"fmt"
	"strings"
	"sync"
	"unicode"

	"codeberg.org/go-pdf/fpdf"
	"golang.org/x/image/font/sfnt"
)

// The faces are the reading view's own (Source Serif 4, Inter, Libre
// Franklin), as static instances of the Google Fonts variable files: fpdf
// reads neither variable fonts nor WOFF2. They were cut with fontTools
// (varLib.instancer at opsz 12 for Source Serif and 14 for Inter, then
// subset to Latin, Greek, Cyrillic and general punctuation, without layout
// tables or hinting, which fpdf does not use). The licences sit beside them.
//
//go:embed fonts/*.ttf
var fontFiles embed.FS

// Families as registered with fpdf. Style "B" is the semibold cut of serif and
// sans; display has only its bold.
const (
	serif   = "serif"
	sans    = "sans"
	display = "display"
)

var faceFiles = []struct{ family, style, file string }{
	{serif, "", "SourceSerif4-Regular.ttf"},
	{serif, "I", "SourceSerif4-Italic.ttf"},
	{serif, "B", "SourceSerif4-Semibold.ttf"},
	{sans, "", "Inter-Regular.ttf"},
	{sans, "B", "Inter-SemiBold.ttf"},
	{display, "B", "LibreFranklin-Bold.ttf"},
}

type loadedFace struct {
	family, style string
	data          []byte
	font          *sfnt.Font
}

var (
	facesOnce sync.Once
	faces     []loadedFace
	facesErr  error
)

func loadFaces() ([]loadedFace, error) {
	facesOnce.Do(func() {
		for _, f := range faceFiles {
			data, err := fontFiles.ReadFile("fonts/" + f.file)
			if err != nil {
				facesErr = err
				return
			}
			parsed, err := sfnt.Parse(data)
			if err != nil {
				facesErr = fmt.Errorf("parse %s: %w", f.file, err)
				return
			}
			faces = append(faces, loadedFace{family: f.family, style: f.style, data: data, font: parsed})
		}
	})
	return faces, facesErr
}

func registerFonts(p *fpdf.Fpdf) error {
	loaded, err := loadFaces()
	if err != nil {
		return err
	}
	for _, f := range loaded {
		p.AddUTF8FontFromBytes(f.family, f.style, f.data)
	}
	return p.Error()
}

// covered reports whether every face has a glyph for r. The faces cover the
// same scripts, so one check serves all of them.
func covered(r rune) bool {
	loaded, err := loadFaces()
	if err != nil || len(loaded) == 0 {
		return false
	}
	var buf sfnt.Buffer
	for _, f := range loaded {
		if gi, err := f.font.GlyphIndex(&buf, r); err != nil || gi == 0 {
			return false
		}
	}
	return true
}

var (
	coverMu    sync.Mutex
	coverCache = map[rune]bool{}
)

// clean makes text printable with the embedded faces. A character none of them
// has (an emoji, CJK) is dropped: fpdf would print nothing for it and can fail
// writing the font. Line breaks and tabs become spaces; typographic spaces
// that must not break stay what they are.
func clean(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	coverMu.Lock()
	defer coverMu.Unlock()
	for _, r := range s {
		switch {
		case r == '\n' || r == '\r' || r == '\t':
			b.WriteByte(' ')
			continue
		case r < 0x20 || r == unicode.ReplacementChar:
			continue
		case r < 0x7f:
			b.WriteRune(r)
			continue
		}
		ok, seen := coverCache[r]
		if !seen {
			ok = covered(r)
			coverCache[r] = ok
		}
		if ok {
			b.WriteRune(r)
		}
	}
	return b.String()
}
