import { describe, expect, it } from "vitest";
import { channelFeedState, channelPollLine, runtimeLabel, shortWhen, showPollLine } from "./subscriptions.ts";

// Local times, so the expectations hold in any zone the tests run in.
const now = new Date(2026, 10, 29, 14, 10);
const at = (day: number, hour: number, minute: number) => new Date(2026, 10, day, hour, minute).toISOString();
// The date is formatted in the runtime's locale, so the expectation is too.
const nov24 = new Date(2026, 10, 24).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const base = {
  enabled: true,
  last_error: undefined as string | undefined,
  last_polled_at: at(29, 14, 2),
  last_success_at: at(29, 14, 2) as string | undefined,
  feed_misses: 0,
  feed_not_found: false,
};

describe("shortWhen", () => {
  it("gives the clock time for today and the date as well for another day", () => {
    expect(shortWhen(at(29, 7, 5), now)).toBe("07:05");
    expect(shortWhen(at(24, 9, 2), now)).toBe(`${nov24}, 09:02`);
  });
});

describe("channelFeedState", () => {
  it("is ok after a poll that read the feed, and before the first poll", () => {
    expect(channelFeedState(base, now)).toEqual({ kind: "ok" });
    expect(channelFeedState({ ...base, last_polled_at: undefined, last_success_at: undefined }, now)).toEqual({
      kind: "ok",
    });
  });

  it("is paused whatever the last poll left behind", () => {
    expect(
      channelFeedState({ ...base, enabled: false, last_error: "x", feed_misses: 9, feed_not_found: true }, now),
    ).toEqual({ kind: "paused" });
  });

  it("calls a 404 cycle below the threshold a miss, with the next poll half an hour on", () => {
    expect(
      channelFeedState(
        { ...base, last_error: "channel feed returned status 404", feed_misses: 1, last_success_at: at(29, 13, 32) },
        now,
      ),
    ).toEqual({ kind: "miss", at: "14:02", next: "14:32" });
  });

  it("calls the feed not found only when the server says so, and since the last success", () => {
    const state = channelFeedState(
      {
        ...base,
        last_error: "channel feed returned status 404",
        feed_misses: 12,
        feed_not_found: true,
        last_success_at: at(24, 9, 2),
      },
      now,
    );
    expect(state.kind).toBe("not-found");
    expect(state).toMatchObject({ polls: 12, since: nov24 });
  });

  it("quotes any other failure", () => {
    expect(channelFeedState({ ...base, last_error: "fetch channel feed: connection reset" }, now)).toEqual({
      kind: "error",
      message: "fetch channel feed: connection reset",
    });
  });
});

describe("channelPollLine", () => {
  it("names the last poll, or the last one that worked while polls fail", () => {
    expect(channelPollLine(base, now)).toBe("polled 14:02");
    expect(channelPollLine({ ...base, last_error: "x", last_success_at: at(29, 13, 32) }, now)).toBe(
      "last success 13:32",
    );
    expect(channelPollLine({ ...base, last_error: "x", last_success_at: undefined }, now)).toBe(
      "no successful poll yet",
    );
    expect(channelPollLine({ ...base, enabled: false }, now)).toBe("not polled while paused");
    expect(channelPollLine({ ...base, last_polled_at: undefined }, now)).toBe("not polled yet");
  });
});

describe("show lines", () => {
  it("says never polled without a poll time", () => {
    expect(showPollLine(undefined, now)).toBe("never polled");
    expect(showPollLine(at(29, 7, 15), now)).toBe("polled 07:15");
  });

  it("gives runtime in hours from one hour on", () => {
    expect(runtimeLabel(172_800)).toBe("48 h");
    expect(runtimeLabel(1_500)).toBe("25 min");
  });
});
