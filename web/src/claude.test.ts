import { describe, expect, it } from "vitest";
import { CLAUDE_PROMPT_LIMIT, claudeHandoff, claudeHeading, claudeUrl } from "./claude.ts";

describe("claudeUrl", () => {
  it("prefills a new chat in the browser or the app", () => {
    expect(claudeUrl("web", "Hä? a&b")).toBe("https://claude.ai/new?q=H%C3%A4%3F%20a%26b");
    expect(claudeUrl("app", "x")).toBe("claude://claude.ai/new?q=x");
  });
});

describe("claudeHandoff", () => {
  it("puts a short text into the prompt", () => {
    expect(claudeHandoff("Summary of \"T\":", "  body \n")).toEqual({ prompt: 'Summary of "T":\n\nbody\n', paste: null });
  });

  it("sends a long text through the clipboard", () => {
    const body = "word ".repeat(CLAUDE_PROMPT_LIMIT);
    const got = claudeHandoff("Transcript of \"T\":", body);
    expect(got.prompt).toBe('Transcript of "T": (pasted below)\n\n');
    expect(got.paste).toBe(body.trim());
  });
});

describe("claudeHeading", () => {
  it("names the source where there is one", () => {
    expect(claudeHeading("Summary", "T", "C", "https://y/1")).toBe('Summary of "T" (C, https://y/1):');
    expect(claudeHeading("Transcript", "", "", "")).toBe('Transcript of "Untitled":');
  });
});
