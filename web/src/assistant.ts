// Handing a summary or a transcript to an AI assistant. Each target opens a
// new chat with its input prefilled; nothing is sent until the reader sends
// it. Which assistant the reader offers is a preference of this browser.

import { useCallback, useState } from "react";

export type Assistant = "claude" | "chatgpt" | "raycast";

export const ASSISTANTS: { value: Assistant; label: string }[] = [
  { value: "claude", label: "Claude" },
  { value: "chatgpt", label: "ChatGPT" },
  { value: "raycast", label: "Raycast AI" },
];

export function assistantLabel(assistant: Assistant): string {
  return ASSISTANTS.find((a) => a.value === assistant)?.label ?? "Claude";
}

/** One place a chat opens. */
export interface AssistantTarget {
  /** The menu's group heading for it. */
  label: string;
  /** The URL that opens a new chat with `prompt` in its input. */
  url: (prompt: string) => string;
  /** The most text that goes into the URL; longer text goes through the
   *  clipboard and the chat opens with the heading alone. */
  limit: number;
  /** A web page opens in a new tab; an app's URL scheme opens in place. */
  newTab: boolean;
}

const q = (base: string, param: string) => (prompt: string) => `${base}?${param}=${encodeURIComponent(prompt)}`;

// Claude documents `q` as cut at about 14,000 characters; the margin is for
// the URL length a server accepts once umlauts and line breaks are encoded.
// ChatGPT documents no limit for its `q`, so it gets the same margin.
// Raycast's add-text deeplink is not in its documentation; it comes from the
// app's deeplink handler (Raycast 2.18), and 20,000 characters arrived whole
// in a test. `extensions/raycast/raycast-ai/ai-chat` no longer exists in
// Raycast 2, and `extensions/raycast/ai/ai-chat?fallbackText=` opens an
// empty chat. add-text fills the input of the open chat and sends nothing.
const TARGETS: Record<Assistant, AssistantTarget[]> = {
  claude: [
    { label: "claude.ai", url: q("https://claude.ai/new", "q"), limit: 12_000, newTab: true },
    { label: "Claude app", url: q("claude://claude.ai/new", "q"), limit: 12_000, newTab: false },
  ],
  chatgpt: [{ label: "chatgpt.com", url: q("https://chatgpt.com/", "q"), limit: 12_000, newTab: true }],
  raycast: [
    {
      label: "Raycast AI Chat",
      url: q("raycast://ai-chat/add-text", "text"),
      limit: 20_000,
      newTab: false,
    },
  ],
};

export function assistantTargets(assistant: Assistant): AssistantTarget[] {
  return TARGETS[assistant] ?? TARGETS.claude;
}

export interface Handoff {
  /** What the chat input is prefilled with. */
  prompt: string;
  /** Text for the clipboard, to paste into the chat; null when the prompt
   *  carries it all. */
  paste: string | null;
}

/** The prompt for one text: the heading and the text, or, where they do not
 *  fit into `limit`, the heading alone and the text to paste after it. */
export function handoff(heading: string, body: string, limit: number): Handoff {
  const whole = `${heading}\n\n${body.trim()}\n`;
  if (whole.length <= limit) return { prompt: whole, paste: null };
  return { prompt: `${heading} (pasted below)\n\n`, paste: body.trim() };
}

/** `Summary of "Title" (Channel, https://…):` */
export function handoffHeading(kind: "Summary" | "Transcript", title: string, channel: string, url: string): string {
  const where = [channel, url].filter(Boolean).join(", ");
  return `${kind} of "${title || "Untitled"}"${where ? ` (${where})` : ""}:`;
}

const STORAGE_KEY = "vimmary.assistant";

function readStored(): Assistant {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "claude" || raw === "chatgpt" || raw === "raycast") return raw;
  } catch {
    // localStorage is unavailable in private windows on some browsers.
  }
  return "claude";
}

/** The assistant the reader offers, stored in this browser like the theme:
 *  which apps are installed is a property of the device, not the account. */
export function useAssistant(): [Assistant, (next: Assistant) => void] {
  const [assistant, setState] = useState<Assistant>(readStored);
  const set = useCallback((next: Assistant) => {
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The choice stays for this page only.
    }
  }, []);
  return [assistant, set];
}
