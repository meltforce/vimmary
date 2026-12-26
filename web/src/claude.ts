// Handing a summary or a transcript to Claude. Claude opens a new chat with
// its input prefilled from `q`; nothing is sent until the reader sends it.

/** Where the chat opens: claude.ai in the browser (on a phone the link may
 *  open the installed app instead), or the desktop app by its URL scheme. */
export type ClaudeTarget = "web" | "app";

/** The most text that goes into the prompt itself. Claude documents `q` as
 *  cut at about 14,000 characters; the rest of the margin is for the URL
 *  length a server accepts once umlauts and line breaks are encoded. Longer
 *  text goes through the clipboard instead. */
export const CLAUDE_PROMPT_LIMIT = 12_000;

export function claudeUrl(target: ClaudeTarget, prompt: string): string {
  const base = target === "app" ? "claude://claude.ai/new" : "https://claude.ai/new";
  return `${base}?q=${encodeURIComponent(prompt)}`;
}

export interface ClaudeHandoff {
  /** What the chat input is prefilled with. */
  prompt: string;
  /** Text for the clipboard, to paste into the chat; null when the prompt
   *  carries it all. */
  paste: string | null;
}

/** The prompt for one text: the heading and the text, or, where they do not
 *  fit, the heading alone and the text to paste after it. */
export function claudeHandoff(heading: string, body: string): ClaudeHandoff {
  const whole = `${heading}\n\n${body.trim()}\n`;
  if (whole.length <= CLAUDE_PROMPT_LIMIT) return { prompt: whole, paste: null };
  return { prompt: `${heading} (pasted below)\n\n`, paste: body.trim() };
}

/** `Summary of "Title" (Channel, https://…):` */
export function claudeHeading(kind: "Summary" | "Transcript", title: string, channel: string, url: string): string {
  const where = [channel, url].filter(Boolean).join(", ");
  return `${kind} of "${title || "Untitled"}"${where ? ` (${where})` : ""}:`;
}
