import type { Depth, DepthState, SummaryPromptsInfo, SummaryView } from "./api.ts";
import { formatTokens } from "./utils.ts";

export const DEPTHS: Depth[] = ["short", "medium", "long"];

export const DEPTH_LABEL: Record<Depth, string> = {
  short: "Short",
  medium: "Medium",
  long: "Long",
};

/** The resummarize endpoint takes the stored key, which calls long "deep". */
export function levelOf(depth: Depth): string {
  return depth === "long" ? "deep" : depth;
}

/** `7 min`, `1 h 12 min`: the length of the source in the head row. */
export function formatLength(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** `7:16`, `1:02:05`: a position in the source, and the badge on a thumbnail. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The line under the length control while a depth is missing: which ones a
 * pick would write, and which switch at once. Empty when all three exist or
 * one is being written (the progress block says it then).
 */
export function lengthHint(depths: DepthState[]): string {
  if (depths.some((d) => d.state === "generating")) return "";
  const missing = depths.filter((d) => d.state === "missing" || d.state === "failed").map((d) => DEPTH_LABEL[d.depth]);
  if (missing.length === 0) return "";
  const stored = depths.filter((d) => d.state === "stored").map((d) => DEPTH_LABEL[d.depth]);
  const first =
    missing.length === 1
      ? `${missing[0]}: not generated. Picking it writes one (about 40 s).`
      : `${list(missing)}: not generated. Picking one writes it (about 40 s).`;
  if (stored.length === 0) return first;
  const second =
    stored.length === 1
      ? `${stored[0]} is stored and opens instantly.`
      : `${list(stored)} are stored and switch instantly.`;
  return `${first} ${second}`;
}

/** How long writing a depth usually takes, for the progress bar. */
const EXPECTED_SECONDS: Record<Depth, number> = { short: 25, medium: 40, long: 90 };

/**
 * The filled share of the progress bar. The server reports no progress, so
 * this is elapsed time against the usual duration, and it stops short of full:
 * a bar at 100% over a job that is still running would be a lie.
 */
export function generationProgress(depth: Depth, elapsedSeconds: number): number {
  return Math.min(0.92, Math.max(0.04, elapsedSeconds / EXPECTED_SECONDS[depth]));
}

const LANGUAGES: Record<string, string> = {
  en: "English",
  de: "German",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  nl: "Dutch",
  pt: "Portuguese",
};

export function languageName(code: string | undefined): string {
  if (!code || code === "same") return "";
  const base = code.toLowerCase().split("-")[0];
  return LANGUAGES[base] ?? code;
}

/** `Medium · English · claude · claude-sonnet-5-5 · 3.0k in / 1.5k out · Nov 29, 07:28` */
export function generationLine(view: SummaryView, locale?: string): string {
  const parts = [DEPTH_LABEL[view.depth], languageName(view.language), view.provider ?? "", view.model ?? ""];
  if ((view.input_tokens ?? 0) > 0) {
    parts.push(`${formatTokens(view.input_tokens!)} in / ${formatTokens(view.output_tokens ?? 0)} out`);
  }
  const at = new Date(view.generated_at);
  if (!Number.isNaN(at.getTime()) && at.getFullYear() > 1) {
    parts.push(
      `${at.toLocaleDateString(locale, { month: "short", day: "numeric" })}, ${at.toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })}`,
    );
  }
  return parts.filter(Boolean).join(" · ");
}

export function chapterId(index: number): string {
  return `ch-${String(index + 1).padStart(2, "0")}`;
}

export type Inline = { text: string; strong?: boolean; code?: boolean };

/**
 * The inline markup a structured summary may carry: **bold** and `code`.
 * Everything else is text, so a stray asterisk shows as an asterisk.
 */
export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let at = 0;
  for (let m = pattern.exec(source); m; m = pattern.exec(source)) {
    if (m.index > at) out.push({ text: source.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ text: m[1], strong: true });
    else out.push({ text: m[2], code: true });
    at = m.index + m[0].length;
  }
  if (at < source.length) out.push({ text: source.slice(at) });
  return out;
}

export type Block = { kind: "p" | "quote"; text: string };

/** A chapter summary as paragraphs; a line starting with ">" is a quote. */
export function parseBlocks(source: string): Block[] {
  return source
    .split(/\n\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const lines = chunk.split("\n");
      if (lines.every((l) => /^\s*>/.test(l))) {
        return { kind: "quote" as const, text: lines.map((l) => l.replace(/^\s*>\s?/, "")).join(" ") };
      }
      return { kind: "p" as const, text: lines.join(" ") };
    });
}

/**
 * A key point of a prose summary. Some carry a leading `12:04 — `; that
 * becomes the timestamp and the rest the text.
 */
export function parseLegacyKeyPoint(raw: string): { text: string; seconds: number | null } {
  const m = raw.match(/^\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[—–-]?\s*(.+)/s);
  if (!m) return { text: raw.trim(), seconds: null };
  const parts = m[1].split(":").map(Number);
  const seconds = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  return { text: m[2].trim(), seconds };
}

/** The index of the chapter the reader is in: the last one whose heading has
 * passed `line` (a y offset in the viewport). -1 above the first. */
export function currentChapter(tops: number[], line: number): number {
  let current = -1;
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= line) current = i;
  }
  return current;
}

export function countWords(text: string | undefined): number {
  const t = (text ?? "").trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Whether rewriting this depth would give prose again: a custom prompt is
 *  stored for it and still asks for the older `{"text": …}` answer. The short
 *  depth has no custom prompt. Unknown prompts count as no. */
export function keepsProse(prompts: SummaryPromptsInfo | undefined, depth: Depth): boolean {
  if (!prompts || depth === "short") return false;
  const [prompt, standard] =
    depth === "medium" ? [prompts.medium, prompts.default_medium] : [prompts.deep, prompts.default_deep];
  return prompt.trim() !== "" && prompt !== standard && !prompt.includes("in_short");
}
