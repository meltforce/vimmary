/** The four views of the Inbox, as `?view=` names them. `new` is the default. */
export const INBOX_VIEWS = ["new", "summarizing", "failed", "captions"] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

/** Reads `?view=`; anything unknown is the New view. */
export function parseInboxView(value: string | null): InboxView {
  return (INBOX_VIEWS as readonly string[]).includes(value ?? "") ? (value as InboxView) : "new";
}

/** The link to one view, for the status lines and toasts that point at it. */
export function inboxPath(view: InboxView): string {
  return view === "new" ? "/inbox" : `/inbox?view=${view}`;
}

/** A length as a player shows it: 7:16, 1:12:40. */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** A length in words, for a meta line: 58 min, 1 h 04 min. */
export function formatMinutes(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}

/**
 * The URL in a pasted text, or null when the paste is not one URL. Only a
 * paste that is nothing but an http(s) URL opens the Add popover: a sentence
 * that happens to contain a link was not meant as a submission.
 */
export function pastedURL(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try {
    return new URL(t).href === "" ? null : t;
  } catch {
    return null;
  }
}

/** Whether a paste event's target takes text itself. */
export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']") !== null;
}

/** "1 video", "3 videos". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}
