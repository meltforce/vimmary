import type { ContentSource, MatchedIn, Passage, SearchItem } from "./api.ts";
import { parseFeedType, sourceOf, type FeedType } from "./today.ts";

/** Rows per page of the Library. */
export const LIBRARY_PAGE_SIZE = 20;

export type ReadState = "all" | "unread";
export type Added = "any" | "week" | "month" | "year";

/** Everything the Library filters by. All of it lives in the URL. */
export interface LibraryFilters {
  type: FeedType;
  read: ReadState;
  added: Added;
  /** A language code, or empty for any. */
  lang: string;
  channel: string;
  topic: string;
  page: number;
}

/** Reads the filters from the query string. `type` also takes the singular
 * forms older links carry. */
export function parseLibraryFilters(params: URLSearchParams, podcasts: boolean): LibraryFilters {
  const rawType = params.get("type");
  const type = parseFeedType(rawType === "video" ? "videos" : rawType === "podcast" ? "podcasts" : rawType, podcasts);
  const added = params.get("added");
  const page = parseInt(params.get("page") ?? "1", 10);
  return {
    type,
    read: params.get("read") === "unread" ? "unread" : "all",
    added: added === "week" || added === "month" || added === "year" ? added : "any",
    lang: params.get("lang") ?? "",
    channel: params.get("channel") ?? "",
    topic: params.get("topic") ?? "",
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

/** The query string of a set of filters; defaults are left out. */
export function libraryQuery(f: LibraryFilters, podcasts: boolean): string {
  const p = new URLSearchParams();
  if (podcasts && f.type !== "all") p.set("type", f.type);
  if (f.read !== "all") p.set("read", f.read);
  if (f.added !== "any") p.set("added", f.added);
  if (f.lang) p.set("lang", f.lang);
  if (f.channel) p.set("channel", f.channel);
  if (f.topic) p.set("topic", f.topic);
  if (f.page > 1) p.set("page", String(f.page));
  const qs = p.toString();
  return qs ? `?${qs}` : "";
}

/** The path of the Library under some filters, for links from other views.
 * Written like Today's links (`%20`, not `+`), so one target has one href. */
export function libraryPath(filters: Partial<Pick<LibraryFilters, "type" | "channel" | "topic">> = {}): string {
  const parts: string[] = [];
  if (filters.type && filters.type !== "all") parts.push(`type=${filters.type}`);
  if (filters.channel) parts.push(`channel=${encodeURIComponent(filters.channel)}`);
  if (filters.topic) parts.push(`topic=${encodeURIComponent(filters.topic)}`);
  return parts.length > 0 ? `/library?${parts.join("&")}` : "/library";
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

export function languageLabel(code: string): string {
  return LANGUAGES[code.toLowerCase().split("-")[0]] ?? code;
}

export interface FilterChip {
  /** Which filter the chip removes. */
  key: "type" | "read" | "added" | "lang" | "channel" | "topic";
  kind: string;
  value: string;
}

/** The filters that are set, as the chips above the list name them. */
export function activeFilters(f: LibraryFilters, podcasts: boolean): FilterChip[] {
  const chips: FilterChip[] = [];
  if (podcasts && f.type !== "all") chips.push({ key: "type", kind: "Type", value: f.type === "videos" ? "Videos" : "Podcasts" });
  if (f.read === "unread") chips.push({ key: "read", kind: "Read state", value: "Unread" });
  if (f.added !== "any") chips.push({ key: "added", kind: "Added", value: `Last ${f.added}` });
  if (f.lang) chips.push({ key: "lang", kind: "Language", value: languageLabel(f.lang) });
  if (f.channel) chips.push({ key: "channel", kind: "Channel", value: f.channel });
  if (f.topic) chips.push({ key: "topic", kind: "Topic", value: f.topic });
  return chips;
}

/** The filters without one of them, back on the first page. */
export function withoutFilter(f: LibraryFilters, key: FilterChip["key"]): LibraryFilters {
  const next = { ...f, page: 1 };
  if (key === "type") next.type = "all";
  else if (key === "read") next.read = "all";
  else if (key === "added") next.added = "any";
  else next[key] = "";
  return next;
}

export function librarySource(f: LibraryFilters): ContentSource | "all" {
  return sourceOf(f.type);
}

/** `November 2026`: the label of a month group. */
export function monthHeading(iso: string, locale?: string): string {
  return new Date(iso).toLocaleDateString(locale, { month: "long", year: "numeric" });
}

export interface MonthGroup<T> {
  key: string;
  at: string;
  items: T[];
}

/** Splits rows that are already newest-first into runs of one calendar month. */
export function groupByMonth<T extends { created_at: string }>(rows: T[]): MonthGroup<T>[] {
  const groups: MonthGroup<T>[] = [];
  for (const row of rows) {
    const d = new Date(row.created_at);
    const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(row);
    else groups.push({ key, at: row.created_at, items: [row] });
  }
  return groups;
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / LIBRARY_PAGE_SIZE));
}

/* ── Search ──────────────────────────────────────────────────────────────── */

export type Where = "all" | "summary" | "transcript";
export type SearchSort = "relevance" | "newest";

export interface SearchFilters {
  q: string;
  where: Where;
  type: FeedType;
  sort: SearchSort;
  channel: string;
}

export function parseSearchFilters(params: URLSearchParams, podcasts: boolean): SearchFilters {
  const where = params.get("where");
  return {
    q: (params.get("q") ?? "").trim(),
    where: where === "summary" || where === "transcript" ? where : "all",
    type: parseFeedType(params.get("type"), podcasts),
    sort: params.get("sort") === "newest" ? "newest" : "relevance",
    channel: params.get("channel") ?? "",
  };
}

export function searchPath(f: Partial<SearchFilters> & { q: string }, podcasts = true): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.where && f.where !== "all") p.set("where", f.where);
  if (podcasts && f.type && f.type !== "all") p.set("type", f.type);
  if (f.sort && f.sort !== "relevance") p.set("sort", f.sort);
  if (f.channel) p.set("channel", f.channel);
  const qs = p.toString();
  return qs ? `/search?${qs}` : "/search";
}

/** The mono line right of a result's meta: where the term stands, how often. */
export function matchLine(item: Pick<SearchItem, "matched_in" | "passage_count" | "match_type">): string {
  const where: Record<MatchedIn, string> = {
    "summary+transcript": "summary + transcript",
    summary: "summary",
    transcript: "transcript only",
    none: "",
  };
  const matched = item.matched_in ?? "none";
  if (matched === "none") {
    return item.match_type === "semantic" ? "related by meaning" : "title, channel or topic";
  }
  const n = item.passage_count;
  return `${where[matched]} · ${n} ${n === 1 ? "passage" : "passages"}`;
}

/** The label above a passage: `Summary · Chapter 02 · The harness`. */
export function passageLabel(p: Pick<Passage, "kind" | "chapter" | "chapter_title" | "exact">): string {
  let label: string;
  switch (p.kind) {
    case "in_short":
      label = "Summary · In short";
      break;
    case "key_point":
      label = "Summary · Key point";
      break;
    case "chapter":
      label = `Summary · Chapter ${String(p.chapter ?? 0).padStart(2, "0")}${p.chapter_title ? ` · ${p.chapter_title}` : ""}`;
      break;
    case "action_item":
      label = "Summary · Things to try";
      break;
    case "transcript":
      label = "Transcript";
      break;
    default:
      label = "Summary";
  }
  return p.exact ? label : `${label} · no exact match`;
}

/** What a passage's button is called for assistive technology. */
export function passageAction(p: Pick<Passage, "kind" | "timestamp">, clock: (s: number) => string): string {
  if (p.timestamp !== null) return `Play from ${clock(p.timestamp)}`;
  return p.kind === "in_short" ? "Open the summary at In short" : "Open the summary";
}
