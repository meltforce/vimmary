import { describe, expect, it } from "vitest";
import { assistantTargets, handoff, handoffHeading } from "./assistant.ts";

describe("assistantTargets", () => {
  it("prefills a new chat for each assistant", () => {
    expect(assistantTargets("claude").map((t) => t.url("Hä? a&b"))).toEqual([
      "https://claude.ai/new?q=H%C3%A4%3F%20a%26b",
      "claude://claude.ai/new?q=H%C3%A4%3F%20a%26b",
    ]);
    expect(assistantTargets("chatgpt").map((t) => t.url("x"))).toEqual(["https://chatgpt.com/?q=x"]);
    expect(assistantTargets("raycast").map((t) => t.url("x"))).toEqual([
      "raycast://extensions/raycast/raycast-ai/ai-chat?fallbackText=x",
    ]);
  });

  it("opens web pages in a new tab and apps in place", () => {
    expect(assistantTargets("claude").map((t) => t.newTab)).toEqual([true, false]);
    expect(assistantTargets("raycast")[0].newTab).toBe(false);
  });
});

describe("handoff", () => {
  it("puts a short text into the prompt", () => {
    expect(handoff('Summary of "T":', "  body \n", 100)).toEqual({ prompt: 'Summary of "T":\n\nbody\n', paste: null });
  });

  it("sends a long text through the clipboard", () => {
    const body = "word ".repeat(100);
    expect(handoff('Transcript of "T":', body, 100)).toEqual({
      prompt: 'Transcript of "T": (pasted below)\n\n',
      paste: body.trim(),
    });
  });
});

describe("handoffHeading", () => {
  it("names the source where there is one", () => {
    expect(handoffHeading("Summary", "T", "C", "https://y/1")).toBe('Summary of "T" (C, https://y/1):');
    expect(handoffHeading("Transcript", "", "", "")).toBe('Transcript of "Untitled":');
  });
});
