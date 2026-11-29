import type { ContentSource, Video } from "./api.ts";
import { excerpt } from "./display.ts";

/** The type filter of the feed. */
export type FeedType = "all" | "videos" | "podcasts";

export function parseFeedType(raw: string | null, podcasts: boolean): FeedType {
  // Without cast2md there is one type and nothing to filter.
  if (!podcasts) return "videos";
  return raw === "videos" || raw === "podcasts" ? raw : "all";
}

/** What the list endpoint is asked for. Its default is videos only, so both
 * sources are asked for by name. */
export function sourceOf(type: FeedType): ContentSource | "all" {
  if (type === "videos") return "youtube";
  if (type === "podcasts") return "podcast";
  return "all";
}

/** `Sunday · November 29`: the date above the title and the day labels. */
export function dayHeading(date: Date | string, locale?: string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const weekday = d.toLocaleDateString(locale, { weekday: "long" });
  const rest = d.toLocaleDateString(locale, {
    month: "long",
    day: "numeric",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
  return `${weekday} · ${rest}`;
}

function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export interface DayGroup<T> {
  key: string;
  /** The timestamp of the group's first row, for the label. */
  at: string;
  items: T[];
}

/** Splits rows that are already newest-first into runs of one calendar day. */
export function groupByDay<T extends { created_at: string }>(rows: T[]): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const row of rows) {
    const key = localDay(row.created_at);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(row);
    else groups.push({ key, at: row.created_at, items: [row] });
  }
  return groups;
}

/**
 * The text under a title. A structured summary has its two or three "in
 * short" sentences; a summary from before that format falls back to the first
 * prose of its text.
 */
export function teaserOf(row: Pick<Video, "in_short" | "summary" | "title">): string {
  return row.in_short?.trim() || excerpt(row.summary, row.title);
}

/** `8 chapters · 4 min read`, with whichever half the row has. */
export function readLine(row: Pick<Video, "chapter_count" | "read_minutes">): string {
  const parts: string[] = [];
  if (row.chapter_count) parts.push(`${row.chapter_count} ${row.chapter_count === 1 ? "chapter" : "chapters"}`);
  if (row.read_minutes) parts.push(`${row.read_minutes} min read`);
  return parts.join(" · ");
}

/** Summaries stored on the local calendar day of `now`, from the stats series. */
export function countToday(days: { date: string; count: number }[] | undefined, now: Date): number | undefined {
  if (!days) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  const key = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return days.find((d) => d.date.slice(0, 10) === key)?.count ?? 0;
}

export function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** The event the empty state sends to open the Add popover. */
export const ADD_EVENT = "vimmary:add";
