package summary

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestParseSummaryJSON_Complete(t *testing.T) {
	sum, err := parseSummaryJSON(`{"text":"Body","topics":["a"],"key_points":["k"],"action_items":[]}`, 0)
	if err != nil {
		t.Fatalf("parseSummaryJSON: %v", err)
	}
	if sum.Text != "Body" {
		t.Errorf("Text = %q, want %q", sum.Text, "Body")
	}
	if len(sum.Topics) != 1 || sum.Topics[0] != "a" {
		t.Errorf("Topics = %v", sum.Topics)
	}
	if sum.ActionItems == nil {
		t.Error("ActionItems should be an empty slice, not nil")
	}
}

func TestParseSummaryJSON_WrappedInCodeFence(t *testing.T) {
	sum, err := parseSummaryJSON("Here you go:\n```json\n{\"text\":\"Body\"}\n```\n", 0)
	if err != nil {
		t.Fatalf("parseSummaryJSON: %v", err)
	}
	if sum.Text != "Body" {
		t.Errorf("Text = %q, want %q", sum.Text, "Body")
	}
}

// A response that hits the output token limit ends inside the JSON object. It
// has to surface as an error — treating it as raw text would store a cut-off
// summary as if it were complete.
func TestParseSummaryJSON_Truncated(t *testing.T) {
	truncated := `{"text":"A long summary that stops mid-sen`
	if _, err := parseSummaryJSON(truncated, 0); !errors.Is(err, errTruncatedJSON) {
		t.Fatalf("parseSummaryJSON(truncated, 0) error = %v, want errTruncatedJSON", err)
	}
}

func TestParseSummaryJSON_NestedObjectsAreNotTruncated(t *testing.T) {
	nested := `{"text":"Body","extra":{"a":{"b":1}},"topics":["x"]}`
	sum, err := parseSummaryJSON(nested, 0)
	if err != nil {
		t.Fatalf("parseSummaryJSON: %v", err)
	}
	if sum.Text != "Body" {
		t.Errorf("Text = %q", sum.Text)
	}
}

// A response with no JSON at all is still usable as plain prose, so it keeps
// falling through to the raw-text path.
func TestParseSummaryJSON_NoJSON(t *testing.T) {
	sum, err := parseSummaryJSON("Just some prose without any object.", 0)
	if err != nil {
		t.Fatalf("parseSummaryJSON: %v", err)
	}
	if !strings.Contains(sum.Text, "Just some prose") {
		t.Errorf("Text = %q", sum.Text)
	}
	if sum.Topics == nil || sum.KeyPoints == nil || sum.ActionItems == nil {
		t.Error("slices should be empty, not nil")
	}
}

const structuredAnswer = `{
  "in_short": "A B-tree serves most queries. The others pay off for specific shapes of data.",
  "key_points": [
    {"claim": "B-tree is the default.", "detail": "It serves equality and range.", "timestamp": "0:45"},
    {"claim": "GIN indexes containment.", "detail": "Arrays and jsonb.", "timestamp": "[1:02:05]"},
    {"claim": "BRIN is tiny.", "detail": "For append-only tables.", "timestamp": null},
    {"claim": "", "detail": "dropped: no claim"}
  ],
  "chapters": [
    {"title": "Why indexes", "timestamp": 0, "summary": "A scan reads every row."},
    {"title": "Past the end", "timestamp": "99:00", "summary": "Later."},
    {"title": " ", "summary": "dropped: no title"}
  ],
  "action_items": ["**Check the plan.** EXPLAIN shows which index is used."],
  "topics": ["postgres"]
}`

func TestParseSummaryJSON_Structured(t *testing.T) {
	sum, err := parseSummaryJSON(structuredAnswer, 4000)
	if err != nil {
		t.Fatalf("parseSummaryJSON: %v", err)
	}
	st := sum.Structured
	if st == nil {
		t.Fatal("Structured is nil for an answer with in_short")
	}
	if len(st.KeyPoints) != 3 {
		t.Fatalf("key points = %d, want 3 (the one without a claim is dropped)", len(st.KeyPoints))
	}
	wantStamps := []int{45, 3725, -1}
	for i, want := range wantStamps {
		got := st.KeyPoints[i].Timestamp
		if want < 0 {
			if got != nil {
				t.Errorf("key point %d timestamp = %d, want nil", i, *got)
			}
			continue
		}
		if got == nil || *got != want {
			t.Errorf("key point %d timestamp = %v, want %d", i, got, want)
		}
	}
	if len(st.Chapters) != 2 {
		t.Fatalf("chapters = %d, want 2 (the one without a title is dropped)", len(st.Chapters))
	}
	if ts := st.Chapters[0].Timestamp; ts == nil || *ts != 0 {
		t.Errorf("first chapter timestamp = %v, want 0", ts)
	}
	// 99:00 is past the 4000 s the source runs.
	if ts := st.Chapters[1].Timestamp; ts != nil {
		t.Errorf("timestamp past the end = %d, want nil", *ts)
	}
	// The older metadata shape stays filled for clients that read it.
	if len(sum.KeyPoints) != 3 || sum.KeyPoints[0] != "B-tree is the default. It serves equality and range." {
		t.Errorf("flat key points = %q", sum.KeyPoints)
	}
	for _, want := range []string{
		"A B-tree serves most queries.",
		"## Key points",
		"- **B-tree is the default.** It serves equality and range. (0:45)",
		"### Why indexes (0:00)",
		"## Things to try",
	} {
		if !strings.Contains(sum.Text, want) {
			t.Errorf("markdown is missing %q:\n%s", want, sum.Text)
		}
	}
}

// A short summary lists its chapters without retelling them, so the markdown
// has no chapter section.
func TestStructuredMarkdown_ShortHasNoChapterSection(t *testing.T) {
	st := &Structured{
		InShort:   "Two sentences.",
		KeyPoints: []KeyPoint{{Claim: "A claim.", Detail: "A detail."}},
		Chapters:  []Chapter{{Title: "Intro"}, {Title: "Main part"}},
	}
	md := st.Markdown()
	if strings.Contains(md, "Chapter by chapter") || strings.Contains(md, "Intro") {
		t.Errorf("markdown of a short summary retells chapters:\n%s", md)
	}
}

// A custom prompt in the older format keeps working: prose, no structure.
func TestParseSummaryJSON_OlderFormatStaysProse(t *testing.T) {
	sum, err := parseSummaryJSON(`{"text":"## Overview\n\nBody","topics":["a"],"key_points":["k1","k2"]}`, 0)
	if err != nil {
		t.Fatalf("parseSummaryJSON: %v", err)
	}
	if sum.Structured != nil {
		t.Error("Structured should be nil for the older format")
	}
	if sum.Text != "## Overview\n\nBody" || len(sum.KeyPoints) != 2 {
		t.Errorf("Text = %q, KeyPoints = %q", sum.Text, sum.KeyPoints)
	}
}

// JSON that carries neither format is an error, never an empty summary.
func TestParseSummaryJSON_NeitherFormat(t *testing.T) {
	if _, err := parseSummaryJSON(`{"topics":["a"]}`, 0); err == nil {
		t.Fatal("want an error for an answer with neither in_short nor text")
	}
}

func TestParseSummaryJSON_TruncatedStructured(t *testing.T) {
	cut := structuredAnswer[:len(structuredAnswer)/2]
	if _, err := parseSummaryJSON(cut, 0); !errors.Is(err, errTruncatedJSON) {
		t.Fatalf("err = %v, want errTruncatedJSON", err)
	}
}

const conversationAnswer = `{
  "in_short": "Sleep is when memory is made.",
  "key_points": [{"claim": "Deep sleep replays the day.", "detail": "That is what moves it into long-term memory.", "timestamp": null}],
  "chapters": [{"title": "Sleep is active work", "timestamp": null, "summary": "The brain switches tasks."}],
  "people": [
    {"name": "Jana Weber", "role": "Host"},
    {"name": " Lukas Brandt ", "role": "Guest · sleep researcher"},
    {"name": "", "role": "dropped: no name"}
  ],
  "disagreements": [
    {"question": "Does REM sleep help you learn facts?", "positions": [
      {"speaker": "Lukas Brandt", "position": "Yes, indirectly.", "timestamp": null},
      {"speaker": "Jana Weber", "position": "Not measurably.", "timestamp": "49:05"}
    ]},
    {"question": "One-sided", "positions": [{"speaker": "Jana Weber", "position": "Only her view."}]},
    {"question": "", "positions": []}
  ],
  "references": [
    {"text": "Matthew Walker, Why We Sleep", "kind": "Book"},
    "A study given as a plain string",
    {"text": " ", "kind": "paper"}
  ],
  "action_items": [],
  "topics": ["sleep"]
}`

// What a conversation adds to the format: who speaks, where they did not
// agree, and what they mentioned.
func TestParseSummaryJSON_Conversation(t *testing.T) {
	sum, err := parseSummaryJSON(conversationAnswer, 4000)
	if err != nil {
		t.Fatalf("parseSummaryJSON: %v", err)
	}
	st := sum.Structured
	if st == nil {
		t.Fatal("Structured is nil")
	}
	if len(st.People) != 2 || st.People[1].Name != "Lukas Brandt" || st.People[1].Role != "Guest · sleep researcher" {
		t.Errorf("people = %+v, want the two with a name, trimmed", st.People)
	}
	// One side alone is an opinion, not a disagreement.
	if len(st.Disagreements) != 1 || len(st.Disagreements[0].Positions) != 2 {
		t.Fatalf("disagreements = %+v, want the one with two sides", st.Disagreements)
	}
	if ts := st.Disagreements[0].Positions[1].Timestamp; ts == nil || *ts != 2945 {
		t.Errorf("position timestamp = %v, want 2945", ts)
	}
	if ts := st.Disagreements[0].Positions[0].Timestamp; ts != nil {
		t.Errorf("null timestamp = %d, want nil", *ts)
	}
	if len(st.References) != 2 || st.References[0].Kind != "book" || st.References[1] != (Reference{Text: "A study given as a plain string"}) {
		t.Errorf("references = %+v, want the kind lowercased and the plain string kept", st.References)
	}
	for _, want := range []string{
		"## In this conversation",
		"- **Lukas Brandt**, Guest · sleep researcher",
		"## Where they disagree",
		"### Does REM sleep help you learn facts?",
		"- **Jana Weber:** Not measurably. (49:05)",
		"- Matthew Walker, Why We Sleep (book)",
	} {
		if !strings.Contains(sum.Text, want) {
			t.Errorf("markdown is missing %q:\n%s", want, sum.Text)
		}
	}
}

// A summary stored before references had a kind carries them as strings.
func TestReference_ReadsAStoredString(t *testing.T) {
	var st Structured
	if err := json.Unmarshal([]byte(`{"in_short":"x","references":["Old style",{"text":"New style","kind":"tool"}]}`), &st); err != nil {
		t.Fatal(err)
	}
	if len(st.References) != 2 || st.References[0].Text != "Old style" || st.References[1].Kind != "tool" {
		t.Errorf("references = %+v", st.References)
	}
}
