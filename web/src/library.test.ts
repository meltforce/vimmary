import { describe, expect, it } from "vitest";
import {
  activeFilters,
  groupByMonth,
  languageLabel,
  libraryPath,
  libraryQuery,
  matchLine,
  monthHeading,
  pageCount,
  parseLibraryFilters,
  parseSearchFilters,
  passageAction,
  passageLabel,
  searchPath,
  withoutFilter,
} from "./library.ts";

const parse = (qs: string, podcasts = true) => parseLibraryFilters(new URLSearchParams(qs), podcasts);

describe("library filters", () => {
  it("reads every filter from the query string and falls back on nonsense", () => {
    expect(parse("type=podcasts&read=unread&added=month&lang=de&channel=A%20B&topic=go&page=3")).toEqual({
      type: "podcasts",
      read: "unread",
      added: "month",
      lang: "de",
      channel: "A B",
      topic: "go",
      page: 3,
    });
    expect(parse("type=x&read=x&added=decade&page=-2")).toEqual({
      type: "all",
      read: "all",
      added: "any",
      lang: "",
      channel: "",
      topic: "",
      page: 1,
    });
  });
  it("accepts the singular type of older links", () => {
    expect(parse("type=podcast").type).toBe("podcasts");
    expect(parse("type=video").type).toBe("videos");
  });
  it("is videos without cast2md and then writes no type", () => {
    const f = parse("type=podcasts&topic=go", false);
    expect(f.type).toBe("videos");
    expect(libraryQuery(f, false)).toBe("?topic=go");
  });
  it("writes only what differs from the default", () => {
    expect(libraryQuery(parse(""), true)).toBe("");
    expect(libraryQuery(parse("read=unread&page=2"), true)).toBe("?read=unread&page=2");
  });
  it("builds links for other views", () => {
    expect(libraryPath()).toBe("/library");
    expect(libraryPath({ type: "podcasts", channel: "Fixture Weekly" })).toBe("/library?type=podcasts&channel=Fixture%20Weekly");
    expect(libraryPath({ topic: "c++" })).toBe("/library?topic=c%2B%2B");
  });
  it("names the set filters and removes one, back on the first page", () => {
    const f = parse("type=videos&read=unread&added=week&lang=de&channel=C&topic=t&page=4");
    expect(activeFilters(f, true).map((c) => `${c.kind}: ${c.value}`)).toEqual([
      "Type: Videos",
      "Read state: Unread",
      "Added: Last week",
      "Language: German",
      "Channel: C",
      "Topic: t",
    ]);
    expect(activeFilters(f, false).map((c) => c.key)).not.toContain("type");
    const next = withoutFilter(f, "channel");
    expect(next.channel).toBe("");
    expect(next.topic).toBe("t");
    expect(next.page).toBe(1);
    expect(withoutFilter(f, "read").read).toBe("all");
  });
  it("labels a language by name and an unknown code by itself", () => {
    expect(languageLabel("de-DE")).toBe("German");
    expect(languageLabel("xx")).toBe("xx");
  });
});

describe("months and pages", () => {
  it("groups newest-first rows into runs of one calendar month", () => {
    const at = (m: number, d: number) => new Date(2026, m, d, 12).toISOString();
    const groups = groupByMonth([{ created_at: at(10, 20) }, { created_at: at(10, 2) }, { created_at: at(9, 30) }]);
    expect(groups.map((g) => g.items.length)).toEqual([2, 1]);
    expect(monthHeading(groups[1].at, "en-US")).toBe("October 2026");
  });
  it("counts twenty rows to a page and never zero pages", () => {
    expect(pageCount(0)).toBe(1);
    expect(pageCount(20)).toBe(1);
    expect(pageCount(21)).toBe(2);
  });
});

describe("search", () => {
  it("reads and writes the query and its filters", () => {
    const f = parseSearchFilters(new URLSearchParams("q=%20agent%20&where=transcript&type=podcasts&sort=newest&channel=X"), true);
    expect(f).toEqual({ q: "agent", where: "transcript", type: "podcasts", sort: "newest", channel: "X" });
    expect(searchPath(f)).toBe("/search?q=agent&where=transcript&type=podcasts&sort=newest&channel=X");
    expect(searchPath({ q: "a b" })).toBe("/search?q=a+b");
    expect(searchPath({ q: "" })).toBe("/search");
    expect(parseSearchFilters(new URLSearchParams("q=a&where=x&sort=x"), true)).toMatchObject({ where: "all", sort: "relevance" });
  });
  it("says where the term stands and how often", () => {
    expect(matchLine({ matched_in: "summary+transcript", passage_count: 9, match_type: "both" })).toBe("summary + transcript · 9 passages");
    expect(matchLine({ matched_in: "transcript", passage_count: 1, match_type: "keyword" })).toBe("transcript only · 1 passage");
    expect(matchLine({ matched_in: "none", passage_count: 0, match_type: "semantic" })).toBe("related by meaning");
    expect(matchLine({ matched_in: "none", passage_count: 0, match_type: "keyword" })).toBe("title, channel or topic");
  });
  it("labels a passage by its place in the summary", () => {
    expect(passageLabel({ kind: "in_short", exact: true })).toBe("Summary · In short");
    expect(passageLabel({ kind: "chapter", chapter: 2, chapter_title: "The harness", exact: true })).toBe("Summary · Chapter 02 · The harness");
    expect(passageLabel({ kind: "action_item", exact: true })).toBe("Summary · Things to try");
    expect(passageLabel({ kind: "transcript", exact: true })).toBe("Transcript");
    expect(passageLabel({ kind: "summary", exact: false })).toBe("Summary · no exact match");
  });
  it("names a passage's button by what it does", () => {
    const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    expect(passageAction({ kind: "transcript", timestamp: 754 }, clock)).toBe("Play from 12:34");
    expect(passageAction({ kind: "in_short", timestamp: null }, clock)).toBe("Open the summary at In short");
    expect(passageAction({ kind: "key_point", timestamp: null }, clock)).toBe("Open the summary");
  });
});
