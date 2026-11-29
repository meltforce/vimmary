import { describe, expect, it } from "vitest";
import { formatClock, formatMinutes, inboxPath, parseInboxView, pastedURL, plural } from "./inbox.ts";

describe("parseInboxView", () => {
  it("reads the four views", () => {
    expect(parseInboxView("summarizing")).toBe("summarizing");
    expect(parseInboxView("failed")).toBe("failed");
    expect(parseInboxView("captions")).toBe("captions");
    expect(parseInboxView("new")).toBe("new");
  });

  it("falls back to New for a missing or unknown value", () => {
    expect(parseInboxView(null)).toBe("new");
    expect(parseInboxView("queue")).toBe("new");
  });
});

describe("inboxPath", () => {
  it("leaves the parameter off for New", () => {
    expect(inboxPath("new")).toBe("/inbox");
    expect(inboxPath("failed")).toBe("/inbox?view=failed");
  });
});

describe("formatClock", () => {
  it("writes minutes and seconds, with hours from one hour on", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(436)).toBe("7:16");
    expect(formatClock(4360)).toBe("1:12:40");
  });
});

describe("formatMinutes", () => {
  it("writes a length in words", () => {
    expect(formatMinutes(20)).toBe("1 min");
    expect(formatMinutes(3480)).toBe("58 min");
    expect(formatMinutes(3840)).toBe("1 h 04 min");
  });
});

describe("pastedURL", () => {
  it("accepts a paste that is one http(s) URL", () => {
    expect(pastedURL("  https://youtu.be/x7Gq2LmP0aE\n")).toBe("https://youtu.be/x7Gq2LmP0aE");
    expect(pastedURL("http://example.com/watch?v=1")).toBe("http://example.com/watch?v=1");
  });

  it("rejects everything else", () => {
    expect(pastedURL("see https://youtu.be/x7Gq2LmP0aE for details")).toBeNull();
    expect(pastedURL("youtu.be/x7Gq2LmP0aE")).toBeNull();
    expect(pastedURL("javascript:alert(1)")).toBeNull();
    expect(pastedURL("")).toBeNull();
  });
});

describe("plural", () => {
  it("picks the form by count", () => {
    expect(plural(1, "video")).toBe("1 video");
    expect(plural(3, "video")).toBe("3 videos");
    expect(plural(0, "episode")).toBe("0 episodes");
  });
});
