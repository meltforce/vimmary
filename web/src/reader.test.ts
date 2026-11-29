import { describe, expect, it } from "vitest";
import type { DepthState, SummaryPromptsInfo, SummaryView } from "./api.ts";
import {
  chapterId,
  currentChapter,
  formatClock,
  formatLength,
  generationLine,
  generationProgress,
  keepsProse,
  languageName,
  lengthHint,
  levelOf,
  parseBlocks,
  parseInline,
  parseLegacyKeyPoint,
} from "./reader.ts";

const depths = (short: DepthState["state"], medium: DepthState["state"], long: DepthState["state"]): DepthState[] => [
  { depth: "short", state: short },
  { depth: "medium", state: medium },
  { depth: "long", state: long },
];

describe("lengthHint", () => {
  it("names the one missing depth and the two that switch at once", () => {
    expect(lengthHint(depths("stored", "stored", "missing"))).toBe(
      "Long: not generated. Picking it writes one (about 40 s). Short and Medium are stored and switch instantly.",
    );
  });
  it("covers an old row with one stored depth", () => {
    expect(lengthHint(depths("missing", "stored", "missing"))).toBe(
      "Short and Long: not generated. Picking one writes it (about 40 s). Medium is stored and opens instantly.",
    );
  });
  it("treats a failed depth as one a pick would write", () => {
    expect(lengthHint(depths("stored", "stored", "failed"))).toContain("Long: not generated.");
  });
  it("says nothing when all exist or one is being written", () => {
    expect(lengthHint(depths("stored", "stored", "stored"))).toBe("");
    expect(lengthHint(depths("stored", "stored", "generating"))).toBe("");
  });
});

describe("formatting", () => {
  it("formats the length of a source", () => {
    expect(formatLength(436)).toBe("7 min");
    expect(formatLength(20)).toBe("1 min");
    expect(formatLength(4320)).toBe("1 h 12 min");
    expect(formatLength(7200)).toBe("2 h");
  });
  it("formats a position", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(95)).toBe("1:35");
    expect(formatClock(3725)).toBe("1:02:05");
  });
  it("maps the depth onto the stored key", () => {
    expect(levelOf("long")).toBe("deep");
    expect(levelOf("short")).toBe("short");
  });
  it("names languages and drops the placeholder", () => {
    expect(languageName("de-DE")).toBe("German");
    expect(languageName("same")).toBe("");
    expect(languageName("ja")).toBe("ja");
  });
  it("builds the generation line from what the summary carries", () => {
    const view: SummaryView = {
      depth: "medium",
      format: "structured",
      text: "",
      word_count: 400,
      read_minutes: 2,
      language: "en",
      provider: "claude",
      model: "claude-sonnet-5-5",
      input_tokens: 3000,
      output_tokens: 1500,
      generated_at: "2026-11-29T07:28:00",
    };
    expect(generationLine(view, "en-US")).toBe(
      "Medium · English · claude · claude-sonnet-5-5 · 3.0k in / 1.5k out · Nov 29, 07:28",
    );
    expect(generationLine({ ...view, provider: undefined, model: undefined, input_tokens: 0 }, "en-US")).toBe(
      "Medium · English · Nov 29, 07:28",
    );
  });
  it("never fills the progress bar", () => {
    expect(generationProgress("medium", 0)).toBeCloseTo(0.04);
    expect(generationProgress("medium", 20)).toBeCloseTo(0.5);
    expect(generationProgress("medium", 600)).toBe(0.92);
  });
});

describe("summary markup", () => {
  it("parses bold and code and leaves a stray asterisk alone", () => {
    expect(parseInline("**Start in a sandbox.** Run `e2b` first, 2 * 3.")).toEqual([
      { text: "Start in a sandbox.", strong: true },
      { text: " Run " },
      { text: "e2b", code: true },
      { text: " first, 2 * 3." },
    ]);
  });
  it("splits a chapter into paragraphs and quotes", () => {
    expect(parseBlocks("First paragraph\nstill first.\n\n> A quote\n> continued.\n\nLast.")).toEqual([
      { kind: "p", text: "First paragraph still first." },
      { kind: "quote", text: "A quote continued." },
      { kind: "p", text: "Last." },
    ]);
  });
  it("reads the timestamp an older key point may open with", () => {
    expect(parseLegacyKeyPoint("12:04 — The harness decides.")).toEqual({ text: "The harness decides.", seconds: 724 });
    expect(parseLegacyKeyPoint("1:02:05 - Late point")).toEqual({ text: "Late point", seconds: 3725 });
    expect(parseLegacyKeyPoint("No timestamp here")).toEqual({ text: "No timestamp here", seconds: null });
  });
});

describe("chapters", () => {
  it("numbers the anchors with two digits", () => {
    expect(chapterId(0)).toBe("ch-01");
    expect(chapterId(11)).toBe("ch-12");
  });
  it("finds the chapter whose heading last passed the line", () => {
    expect(currentChapter([300, 900, 1500], 120)).toBe(-1);
    expect(currentChapter([-400, 80, 700], 120)).toBe(1);
    expect(currentChapter([-900, -400, -20], 120)).toBe(2);
  });
});

describe("keepsProse", () => {
  const prompts: SummaryPromptsInfo = {
    source: "youtube",
    medium: 'Answer {"text": "..."}',
    deep: 'Return in_short and key_points',
    default_medium: "default medium with in_short",
    default_deep: 'Return in_short and key_points',
  };
  it("is true for a depth with a custom prompt in the older format", () => {
    expect(keepsProse(prompts, "medium")).toBe(true);
  });
  it("is false for the default prompt, the short depth and unknown prompts", () => {
    expect(keepsProse(prompts, "long")).toBe(false);
    expect(keepsProse(prompts, "short")).toBe(false);
    expect(keepsProse(undefined, "medium")).toBe(false);
  });
  it("is false for a custom prompt that asks for the structured answer", () => {
    expect(keepsProse({ ...prompts, medium: "custom, with in_short" }, "medium")).toBe(false);
  });
});
