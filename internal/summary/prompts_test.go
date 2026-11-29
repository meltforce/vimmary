package summary

import (
	"strings"
	"testing"
)

func TestPromptFor(t *testing.T) {
	tests := []struct {
		source   string
		level    string
		contains string
	}{
		{"youtube", "short", "table of contents only"},
		{"youtube", "medium", "one paragraph of two to four sentences"},
		{"youtube", "deep", "two to four paragraphs"},
		{"youtube", "", "one paragraph of two to four sentences"},        // default to medium
		{"youtube", "unknown", "one paragraph of two to four sentences"}, // unknown defaults to medium
		{"podcast", "short", "This is a conversation"},
		{"podcast", "medium", "This is a conversation"},
		{"podcast", "deep", "two to four paragraphs"},
		{"podcast", "", "This is a conversation"},
		{"", "medium", "video summary assistant"}, // unknown source falls back to video
		{"unknown", "deep", "video summary assistant"},
	}

	for _, tt := range tests {
		t.Run(tt.source+"/"+tt.level, func(t *testing.T) {
			got := promptFor(tt.source, tt.level)
			if !strings.Contains(got, tt.contains) {
				t.Errorf("promptFor(%q, %q) should contain %q", tt.source, tt.level, tt.contains)
			}
		})
	}
}

// Every built-in prompt asks for the structured format the reading view lays
// out, and tells the model what to do where the transcript has no timing.
func TestBuiltInPromptsAskForTheStructuredFormat(t *testing.T) {
	for _, source := range []string{"youtube", "podcast"} {
		for _, level := range Levels {
			tmpl := DefaultPromptFor(source, level)
			for _, want := range []string{`"in_short"`, `"key_points"`, `"claim"`, `"chapters"`, `"topics"`, `"action_items"`, "every timestamp is null", "Two to five words"} {
				if !strings.Contains(tmpl, want) {
					t.Errorf("%s/%s prompt is missing %s", source, level, want)
				}
			}
		}
	}
	if !strings.Contains(DefaultPromptFor("podcast", "deep"), `"references"`) {
		t.Error("podcast deep prompt should ask for references")
	}
	// Who speaks and where they disagree belongs to every depth of a
	// conversation, and to no video summary.
	for _, level := range Levels {
		podcast, video := DefaultPromptFor("podcast", level), DefaultPromptFor("youtube", level)
		for _, field := range []string{`"people"`, `"disagreements"`} {
			if !strings.Contains(podcast, field) {
				t.Errorf("podcast/%s prompt is missing %s", level, field)
			}
			if strings.Contains(video, field) {
				t.Errorf("youtube/%s prompt asks for %s", level, field)
			}
		}
	}
	if strings.Contains(DefaultPromptFor("youtube", "deep"), `"references"`) {
		t.Error("video prompts carry no references field")
	}
}

// With segments the model sees a marker about every thirty seconds; without
// them the transcript goes in as it is.
func TestRequestTranscriptText(t *testing.T) {
	plain := Request{Transcript: "one two three"}
	if got := plain.transcriptText(); got != "one two three" {
		t.Errorf("without segments = %q", got)
	}
	timed := Request{
		Transcript: "ignored",
		Segments: []Segment{
			{Start: 0, Text: "Welcome."},
			{Start: 12.4, Text: " Today, indexes. "},
			{Start: 31, Text: "A B-tree keeps keys sorted."},
			{Start: 3725, Text: "Thanks."},
		},
	}
	want := "[0:00] Welcome. Today, indexes.\n[0:31] A B-tree keeps keys sorted.\n[1:02:05] Thanks."
	if got := timed.transcriptText(); got != want {
		t.Errorf("with segments = %q, want %q", got, want)
	}
	if !strings.Contains(timed.prompt(), "[0:31] A B-tree") {
		t.Error("prompt() should carry the timed transcript")
	}
}

func TestReadMinutes(t *testing.T) {
	for words, want := range map[int]int{0: 0, 1: 1, 100: 1, 230: 1, 400: 2, 920: 4} {
		if got := ReadMinutes(words); got != want {
			t.Errorf("ReadMinutes(%d) = %d, want %d", words, got, want)
		}
	}
}

// Every built-in prompt has to carry all three placeholders, otherwise
// BuildPrompt silently drops the transcript or the language instruction.
func TestPromptPlaceholders(t *testing.T) {
	for _, source := range []string{"youtube", "podcast"} {
		for _, level := range Levels {
			t.Run(source+"/"+level, func(t *testing.T) {
				tmpl := DefaultPromptFor(source, level)
				for _, ph := range []string{"{{TITLE}}", "{{LANGUAGE}}", "{{TRANSCRIPT}}"} {
					if !strings.Contains(tmpl, ph) {
						t.Errorf("prompt is missing %s", ph)
					}
				}
				built := BuildPrompt(tmpl, "Some Show — Episode 12", "de", "transcript body")
				if strings.Contains(built, "{{") {
					t.Error("BuildPrompt left a placeholder unreplaced")
				}
				if !strings.Contains(built, "Some Show — Episode 12") {
					t.Error("BuildPrompt did not substitute the title")
				}
				if !strings.Contains(built, "transcript body") {
					t.Error("BuildPrompt did not substitute the transcript")
				}
			})
		}
	}
}

// The podcast path passes LangSameAsTranscript because cast2md reports no
// language for an episode.
func TestLangSameAsTranscript(t *testing.T) {
	got := languageInstruction(LangSameAsTranscript)
	if !strings.Contains(got, "same language as the transcript") {
		t.Errorf("languageInstruction(%q) = %q", LangSameAsTranscript, got)
	}
}

func TestMaxOutputTokens(t *testing.T) {
	if got := maxOutputTokens("short"); got != 3000 {
		t.Errorf("short budget = %d, want 3000", got)
	}
	if got := maxOutputTokens("medium"); got != 6000 {
		t.Errorf("medium budget = %d, want 6000", got)
	}
	if got := maxOutputTokens("deep"); got != 16000 {
		t.Errorf("deep budget = %d, want 16000", got)
	}
	if got := maxOutputTokens(""); got != 6000 {
		t.Errorf("empty level budget = %d, want the medium budget 6000", got)
	}
}

func TestBuildPrompt(t *testing.T) {
	template := "Title: {{TITLE}}\n{{LANGUAGE}}\nTranscript: {{TRANSCRIPT}}"
	result := BuildPrompt(template, "My Video", "en", "Hello world")

	if !strings.Contains(result, "Title: My Video") {
		t.Error("BuildPrompt should replace {{TITLE}}")
	}
	if !strings.Contains(result, "English") {
		t.Error("BuildPrompt should replace {{LANGUAGE}} with language instruction")
	}
	if !strings.Contains(result, "Transcript: Hello world") {
		t.Error("BuildPrompt should replace {{TRANSCRIPT}}")
	}
	if strings.Contains(result, "{{") {
		t.Error("BuildPrompt should not leave any placeholders")
	}
}

func TestBuildPrompt_CustomTemplate(t *testing.T) {
	custom := "Summarize {{TITLE}} in {{LANGUAGE}} from: {{TRANSCRIPT}}"
	result := BuildPrompt(custom, "Test", "de", "transcript text")

	if !strings.Contains(result, "Summarize Test") {
		t.Error("custom template should replace {{TITLE}}")
	}
	if !strings.Contains(result, "German") {
		t.Error("custom template should replace {{LANGUAGE}} with German instruction")
	}
	if !strings.Contains(result, "transcript text") {
		t.Error("custom template should replace {{TRANSCRIPT}}")
	}
}

func TestLanguageInstruction(t *testing.T) {
	tests := []struct {
		lang string
		want string
	}{
		{"en", "English"},
		{"EN", "English"},
		{"en-US", "English"},
		{"de", "German"},
		{"de-DE", "German"},
		{"fr", "French"},
		{"es", "Spanish"},
		{"", "English"},
		{"ja", "same language as the transcript"},
		{"zh", "same language as the transcript"},
	}

	for _, tt := range tests {
		t.Run("lang="+tt.lang, func(t *testing.T) {
			got := languageInstruction(tt.lang)
			if !strings.Contains(got, tt.want) {
				t.Errorf("languageInstruction(%q) = %q, want to contain %q", tt.lang, got, tt.want)
			}
		})
	}
}
