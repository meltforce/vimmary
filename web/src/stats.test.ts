import { describe, expect, it } from "vitest";
import { busiestWeekday, compactCount, fillDays, hoursLabel } from "./stats.ts";

describe("fillDays", () => {
  const today = new Date(2026, 10, 29); // Nov 29, 2026

  it("returns one entry per day ending today, zero where the server listed none", () => {
    const filled = fillDays(
      [
        { date: "2026-11-27", count: 5 },
        { date: "2026-11-29T00:00:00Z", count: 2 },
        { date: "2026-09-01", count: 9 }, // outside the window
      ],
      today,
    );
    expect(filled).toHaveLength(30);
    expect(filled[0]).toEqual({ date: "2026-10-31", count: 0 });
    expect(filled.slice(-3)).toEqual([
      { date: "2026-11-27", count: 5 },
      { date: "2026-11-28", count: 0 },
      { date: "2026-11-29", count: 2 },
    ]);
    expect(filled.reduce((n, d) => n + d.count, 0)).toBe(7);
  });
});

describe("busiestWeekday", () => {
  it("sums by weekday", () => {
    expect(
      busiestWeekday([
        { date: "2026-11-21", count: 3 }, // Saturday
        { date: "2026-11-28", count: 3 }, // Saturday
        { date: "2026-11-25", count: 5 }, // Wednesday
      ]),
    ).toBe("Saturday");
  });

  it("is a dash when nothing was added", () => {
    expect(busiestWeekday([])).toBe("—");
    expect(busiestWeekday([{ date: "2026-11-28", count: 0 }])).toBe("—");
  });
});

describe("labels", () => {
  it("hoursLabel switches to minutes below one hour", () => {
    expect(hoursLabel(312.4)).toBe("312 h");
    expect(hoursLabel(0.5)).toBe("30 min");
  });

  it("compactCount", () => {
    expect(compactCount(950)).toBe("950");
    expect(compactCount(3000)).toBe("3.0k");
    expect(compactCount(1_540_000)).toBe("1.5M");
  });
});
