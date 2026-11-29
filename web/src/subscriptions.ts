import type { ChannelSubscription } from "./api.ts";

/**
 * What the Channels and Podcasts views say about a subscription's polling.
 * Kept apart from the components because every branch of it is wording that
 * depends on times, and that is easier to pin down in a unit test than in a
 * browser.
 */

/** Where a followed channel's rows are in the library. */
export function channelLibraryLink(channel: string): string {
  return `/library?channel=${encodeURIComponent(channel)}`;
}

/** Where a show's episodes are listed. */
export function showLibraryLink(title: string): string {
  return `/podcasts?channel=${encodeURIComponent(title)}`;
}

/** The shows view. It moves to /podcasts once the episode list there is gone. */
export const SHOWS_PATH = "/podcasts/shows";

/** The poller's interval; the server's constant is channelPollInterval. */
export const CHANNEL_POLL_MINUTES = 30;

/**
 * A time for a status line: the clock time for today, the date as well for
 * any other day.
 */
export function shortWhen(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

/** The date alone, for "since Nov 24". */
export function shortDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export type ChannelFeedState =
  /** Paused: not polled at all. */
  | { kind: "paused" }
  /** The last poll read the feed, or none has run yet. */
  | { kind: "ok" }
  /** The feed answered 404 in the last cycle or the last few. For a live
   * channel that is ordinary; the next poll usually reads it. */
  | { kind: "miss"; at?: string; next?: string }
  /** 404 for long enough that the channel is probably gone. */
  | { kind: "not-found"; polls: number; since?: string }
  /** Any other failure, in the server's words. */
  | { kind: "error"; message: string };

type PollFields = Pick<
  ChannelSubscription,
  "enabled" | "last_error" | "last_polled_at" | "last_success_at" | "feed_misses" | "feed_not_found"
>;

export function channelFeedState(sub: PollFields, now: Date = new Date()): ChannelFeedState {
  if (!sub.enabled) return { kind: "paused" };
  if (sub.feed_not_found) {
    return {
      kind: "not-found",
      polls: sub.feed_misses,
      since: sub.last_success_at ? shortDay(sub.last_success_at) : undefined,
    };
  }
  if (!sub.last_error) return { kind: "ok" };
  if (sub.feed_misses > 0) {
    const next = sub.last_polled_at
      ? new Date(new Date(sub.last_polled_at).getTime() + CHANNEL_POLL_MINUTES * 60_000)
      : undefined;
    return {
      kind: "miss",
      at: sub.last_polled_at ? shortWhen(sub.last_polled_at, now) : undefined,
      next: next ? shortWhen(next.toISOString(), now) : undefined,
    };
  }
  return { kind: "error", message: sub.last_error };
}

/**
 * The second half of a channel row's mono line. While the last poll failed it
 * names the last one that worked, which is the time that still means something.
 */
export function channelPollLine(sub: PollFields, now: Date = new Date()): string {
  if (!sub.enabled) return "not polled while paused";
  if (sub.last_error) {
    return sub.last_success_at ? `last success ${shortWhen(sub.last_success_at, now)}` : "no successful poll yet";
  }
  return sub.last_polled_at ? `polled ${shortWhen(sub.last_polled_at, now)}` : "not polled yet";
}

/** The second half of a show row's mono line. */
export function showPollLine(lastPolledAt: string | undefined, now: Date = new Date()): string {
  return lastPolledAt ? `polled ${shortWhen(lastPolledAt, now)}` : "never polled";
}

/** 172800 seconds are "48 h"; under an hour it is minutes. */
export function runtimeLabel(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}

/** The depth names of the three stored levels. `deep` is shown as Long. */
export const DEPTHS = [
  { level: "short", label: "Short" },
  { level: "medium", label: "Medium" },
  { level: "deep", label: "Long" },
] as const;
