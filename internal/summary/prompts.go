package summary

import "strings"

// The built-in prompts ask for a structured summary: what the source says in
// two or three sentences, the claims with timestamps, and the source chapter
// by chapter. Each is one text, so the Settings page can show and replace it
// whole. A custom prompt in the older format ({"text": ...}) still works; its
// summary is stored and shown as prose.

const timestampRules = `Timestamps: where the transcript carries time markers like [12:34], give each
timestamp as the marker at or just before the passage, written "m:ss" or
"h:mm:ss". Where the transcript has no time markers, every timestamp is null.
Never invent a time.`

const formatRules = `Formatting: plain sentences in every field. **bold** is allowed inside chapter
summaries and action items. No *italic*, no headings, no lists inside a field.`

const jsonContract = `Return ONLY valid JSON with these fields:
{
  "in_short": "Two or three sentences.",
  "key_points": [{"claim": "One short sentence.", "detail": "One supporting sentence.", "timestamp": "1:30"}],
  "chapters": [{"title": "Two to five words", "timestamp": "0:00", "summary": "..."}],
  "action_items": ["**Short imperative sentence.** One sentence on why or how."],
  "topics": ["tag1", "tag2"]
}`

const videoIntro = `You are a video summary assistant. Summarize the following video transcript for
a reader who wants to know what it says without watching it.

Video title: {{TITLE}}

{{LANGUAGE}}
`

const podcastIntro = `You are a podcast summary assistant. Summarize the following podcast episode
transcript for a reader who wants to know what was said without listening.

Episode: {{TITLE}}

{{LANGUAGE}}

This is a conversation, not a presentation. The transcript has no chapter marks
and any speaker labels in it may be wrong or missing. Work out from the content
who is speaking, and derive the chapters from where the subject changes.

Skip entirely: advertising and sponsor reads, subscription and review appeals,
and the recurring intro and outro banter. They carry no content.

Introduce the hosts and any guests by name and by what they do, attribute
positions to the person who held them, and leave disagreements standing as
disagreements rather than smoothing them into consensus.
`

const inShortRule = `- "in_short": two or three sentences that state what it says, not what it is
  about. No lead-in such as "This video" or "In this episode".
- "key_points": three to five. Each "claim" is one short sentence that stands on
  its own, each "detail" one sentence that supports it.`

const topicsRule = `- "action_items": what a reader could do or try, each starting with a short
  imperative sentence in **bold**. An empty list if there is nothing to do.
- "topics": 3-7 lowercase tags.`

const shortBody = `
Write a short summary:
` + inShortRule + `
- "chapters": the source in running order, one entry per subject, usually four
  to ten. Each "title" is two to five words. Leave every "summary" an empty
  string: at this length the chapters are a table of contents only.
` + topicsRule + `
`

const mediumBody = `
Write a summary:
` + inShortRule + `
- "chapters": the source in running order, one entry per subject, usually four
  to ten. Each "title" is two to five words, never a sentence. Each "summary"
  is one paragraph of two to four sentences that retells the chapter.
` + topicsRule + `
`

const deepBody = `
Write a detailed summary:
` + inShortRule + `
- "chapters": the source in running order, one entry per subject, usually five
  to twelve. Each "title" is two to five words, never a sentence. Each
  "summary" retells the chapter in full: two to four paragraphs separated by a
  blank line, with the argument, the examples and the numbers given. A quote
  that carries the argument goes on its own line starting with "> ".
` + topicsRule + `
`

// What a conversation has that a talk does not. The fields are asked for at
// every depth: who speaks belongs to the shortest summary too.
const podcastPeopleRule = `- "people": the hosts and guests who speak, each with "name" and "role"
  ("Host", or "Guest" with what they do after a middle dot). Leave the list
  empty if the transcript does not tell who is speaking.
- "disagreements": questions the speakers did not come to agree on. Each has
  the "question" and two or more "positions", each with the "speaker", their
  "position" in one or two sentences as they put it, and a "timestamp". An
  empty list if they agreed or only one view was given; do not make a
  difference of emphasis into a dispute.
`

const podcastReferencesRule = `- "references": every person, book, paper, tool, company and link mentioned,
  each with "text" and a one-word lowercase "kind" (book, paper, person, tool,
  company, link). Omit the field if nothing was mentioned.
`

const promptTail = `
` + timestampRules + `

` + formatRules + `

` + jsonContract + `

Transcript:
{{TRANSCRIPT}}`

const (
	shortPrompt  = videoIntro + shortBody + promptTail
	mediumPrompt = videoIntro + mediumBody + promptTail
	deepPrompt   = videoIntro + deepBody + promptTail

	podcastShortPrompt  = podcastIntro + shortBody + podcastPeopleRule + promptTail
	podcastMediumPrompt = podcastIntro + mediumBody + podcastPeopleRule + promptTail
	podcastDeepPrompt   = podcastIntro + deepBody + podcastPeopleRule + podcastReferencesRule + promptTail
)

// LangSameAsTranscript asks for the transcript's own language. cast2md reports
// no language for an episode, so the podcast path passes this rather than an
// empty string, which would mean English.
const LangSameAsTranscript = "same"

// promptFor returns the built-in prompt template for a source and level.
// An unknown source falls back to the video prompts, an unknown level to
// medium.
func promptFor(source, level string) string {
	if source == "podcast" {
		switch level {
		case LevelShort:
			return podcastShortPrompt
		case LevelDeep:
			return podcastDeepPrompt
		}
		return podcastMediumPrompt
	}
	switch level {
	case LevelShort:
		return shortPrompt
	case LevelDeep:
		return deepPrompt
	}
	return mediumPrompt
}

// DefaultPromptFor returns the default prompt template for a source and level.
func DefaultPromptFor(source, level string) string {
	return promptFor(source, level)
}

// WithTopicReuseHint prepends the existing tag vocabulary to a prompt. It is
// a preface rather than a template placeholder so it also reaches custom
// prompts, which know nothing about a {{TOPICS}} slot.
func WithTopicReuseHint(prompt string, topics []string) string {
	if len(topics) == 0 {
		return prompt
	}
	return "For the topic tags: prefer reusing tags from this existing set when they fit the content, " +
		"and invent a new tag only when none fits: " + strings.Join(topics, ", ") + "\n\n" + prompt
}

// BuildPrompt replaces named placeholders in a prompt template with actual values.
func BuildPrompt(template, title, language, transcript string) string {
	r := strings.NewReplacer(
		"{{TITLE}}", title,
		"{{LANGUAGE}}", languageInstruction(language),
		"{{TRANSCRIPT}}", transcript,
	)
	return r.Replace(template)
}

func languageInstruction(lang string) string {
	// Normalize "de-DE" → "de", "en-US" → "en", etc.
	base, _, _ := strings.Cut(strings.ToLower(lang), "-")
	switch base {
	case "en", "":
		return "Write the entire summary in English."
	case "de":
		return "Write the entire summary in German (Deutsch)."
	case "fr":
		return "Write the entire summary in French (Français)."
	case "es":
		return "Write the entire summary in Spanish (Español)."
	default:
		return "Write the entire summary in the same language as the transcript."
	}
}
