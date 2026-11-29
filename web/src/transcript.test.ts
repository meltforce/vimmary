import { describe, expect, it } from "vitest";
import { findActiveIndex, formatTimestamp, searchSegments } from "./transcript.ts";
import type { TranscriptSegment } from "./api.ts";

const segments: TranscriptSegment[] = [
  { s: 0, d: 2.5, t: "Hello and welcome" },
  { s: 2.5, d: 3, t: "to this Video about Go" },
  { s: 5.5, d: 4, t: "concurrency patterns" },
  { s: 9.5, d: 2, t: "and channels in go" },
];

describe("findActiveIndex", () => {
  it("is -1 before the first segment", () => {
    expect(findActiveIndex(segments, -1)).toBe(-1);
  });

  it("matches a start boundary exactly", () => {
    expect(findActiveIndex(segments, 2.5)).toBe(1);
  });

  it("stays on the running segment between starts", () => {
    expect(findActiveIndex(segments, 4)).toBe(1);
  });

  it("sticks to the last segment past the end", () => {
    expect(findActiveIndex(segments, 100)).toBe(3);
  });

  it("is -1 for an empty transcript", () => {
    expect(findActiveIndex([], 5)).toBe(-1);
  });
});

describe("searchSegments", () => {
  it("matches case-insensitively", () => {
    expect(searchSegments(segments, "GO")).toEqual([1, 3]);
  });

  it("returns nothing for no match", () => {
    expect(searchSegments(segments, "rust")).toEqual([]);
  });

  it("treats a blank query as no query", () => {
    expect(searchSegments(segments, "   ")).toEqual([]);
  });
});

describe("formatTimestamp", () => {
  it("renders m:ss under an hour", () => {
    expect(formatTimestamp(59)).toBe("0:59");
    expect(formatTimestamp(61)).toBe("1:01");
  });

  it("renders h:mm:ss above an hour", () => {
    expect(formatTimestamp(3600 + 2 * 60 + 3)).toBe("1:02:03");
  });

  it("floors fractional seconds and clamps negatives", () => {
    expect(formatTimestamp(12.9)).toBe("0:12");
    expect(formatTimestamp(-3)).toBe("0:00");
  });
});

import { chapterLineStarts, findChapterIndex, splitMatches } from "./transcript.ts";

describe("chapters in the player", () => {
  const chapters = [
    { title: "Why", start: 0 },
    { title: "B-tree", start: 95 },
    { title: "GIN", start: 240 },
  ];
  it("finds the chapter playing at a time", () => {
    expect(findChapterIndex(chapters, 0)).toBe(0);
    expect(findChapterIndex(chapters, 94)).toBe(0);
    expect(findChapterIndex(chapters, 95)).toBe(1);
    expect(findChapterIndex(chapters, 900)).toBe(2);
    expect(findChapterIndex([{ title: "Late", start: 30 }], 10)).toBe(-1);
  });
  it("puts each chapter heading before the first line at or after its start", () => {
    const segments = [0, 6, 48, 95, 101, 246].map((s) => ({ s, d: 1, t: "x" }));
    // GIN starts at 240 and the next line is at 246.
    expect([...chapterLineStarts(segments, chapters)]).toEqual([
      [0, 0],
      [3, 1],
      [5, 2],
    ]);
    // A chapter after the last line has no line to stand before.
    expect(chapterLineStarts(segments, [{ title: "End", start: 999 }]).size).toBe(0);
  });
});

describe("splitMatches", () => {
  it("splits a line around every match, case-insensitive", () => {
    expect(splitMatches("Sandbox first, then a sandbox again", "sandbox")).toEqual([
      { text: "Sandbox", match: true },
      { text: " first, then a ", match: false },
      { text: "sandbox", match: true },
      { text: " again", match: false },
    ]);
  });
  it("leaves the line whole without a query", () => {
    expect(splitMatches("plain", " ")).toEqual([{ text: "plain", match: false }]);
  });
});
