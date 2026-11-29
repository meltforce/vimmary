import { describe, expect, it } from "vitest";
import { countToday, dayHeading, groupByDay, parseFeedType, plural, readLine, sourceOf, teaserOf } from "./today.ts";

describe("feed type", () => {
  it("defaults to all and accepts the two narrower types", () => {
    expect(parseFeedType(null, true)).toBe("all");
    expect(parseFeedType("podcasts", true)).toBe("podcasts");
    expect(parseFeedType("nonsense", true)).toBe("all");
  });
  it("is videos without cast2md, whatever the URL says", () => {
    expect(parseFeedType("podcasts", false)).toBe("videos");
    expect(parseFeedType(null, false)).toBe("videos");
  });
  it("names both sources explicitly, because the endpoint defaults to videos", () => {
    expect(sourceOf("all")).toBe("all");
    expect(sourceOf("videos")).toBe("youtube");
    expect(sourceOf("podcasts")).toBe("podcast");
  });
});

describe("days", () => {
  it("writes the weekday and the date around a middle dot", () => {
    const thisYear = new Date().getFullYear();
    expect(dayHeading(new Date(thisYear, 10, 27, 12), "en-US")).toMatch(/^[A-Z][a-z]+day · November 27$/);
    expect(dayHeading(new Date(2020, 0, 5, 12), "en-US")).toBe("Sunday · January 5, 2020");
  });
  it("groups newest-first rows into runs of one local day", () => {
    const at = (d: number, h: number) => new Date(2026, 10, d, h).toISOString();
    const groups = groupByDay([{ created_at: at(29, 9) }, { created_at: at(27, 18) }, { created_at: at(27, 8) }, { created_at: at(26, 8) }]);
    expect(groups.map((g) => g.items.length)).toEqual([1, 2, 1]);
    expect(groups[1].at).toBe(at(27, 18));
  });
  it("counts the summaries of the local day", () => {
    const now = new Date(2026, 10, 29, 23);
    expect(countToday([{ date: "2026-11-28T00:00:00Z", count: 4 }, { date: "2026-11-29T00:00:00Z", count: 2 }], now)).toBe(2);
    expect(countToday([{ date: "2026-11-28T00:00:00Z", count: 4 }], now)).toBe(0);
    expect(countToday(undefined, now)).toBeUndefined();
  });
});

describe("row text", () => {
  it("uses the in-short of a structured summary", () => {
    expect(teaserOf({ in_short: " Two sentences. ", summary: "## Key points", title: "T" })).toBe("Two sentences.");
  });
  it("falls back to the first prose of an older summary", () => {
    expect(teaserOf({ summary: "## Overview\n\nHow `context.Context` works.\n\n## Rules", title: "T" })).toBe(
      "How context.Context works.",
    );
    expect(teaserOf({ title: "T" })).toBe("");
  });
  it("builds the chapters and read-time line from what the row has", () => {
    expect(readLine({ chapter_count: 8, read_minutes: 4 })).toBe("8 chapters · 4 min read");
    expect(readLine({ chapter_count: 1, read_minutes: 1 })).toBe("1 chapter · 1 min read");
    expect(readLine({ read_minutes: 2 })).toBe("2 min read");
    expect(readLine({})).toBe("");
  });
  it("pluralises counts", () => {
    expect(plural(1, "new summary", "new summaries")).toBe("1 new summary");
    expect(plural(0, "new summary", "new summaries")).toBe("0 new summaries");
  });
});
