import type { Page } from "@playwright/test";
import { withFeatures } from "./fixtures.ts";

// Answers of an instance with more subscription states than the fixtures
// carry: channel feeds that miss, shows from a cast2md the instance under
// test does not have. Times are relative to now, so "today" stays today.

const minutesAgo = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

export function channel(id: number, title: string, over: Record<string, unknown> = {}) {
  return {
    id,
    user_id: 1,
    channel_id: `UCmock${String(id).padStart(18, "0")}`,
    title,
    enabled: true,
    last_polled_at: minutesAgo(8),
    last_success_at: minutesAgo(8),
    feed_misses: 0,
    feed_not_found: false,
    new_count: 0,
    library_count: 0,
    created_at: minutesAgo(100_000),
    updated_at: minutesAgo(8),
    ...over,
  };
}

export function show(id: number, title: string, over: Record<string, unknown> = {}) {
  return {
    feed_id: String(id),
    title,
    episode_count: 212,
    completed_count: 148,
    transcribable_count: 64,
    subscribed: true,
    detail_level: "medium",
    initial_backfill: 5,
    initialized: true,
    summarized_count: 31,
    last_polled_at: minutesAgo(55),
    ...over,
  };
}

/** GET /api/v1/channels answers with these; other methods reach the server. */
export async function withChannels(page: Page, channels: unknown[]) {
  await page.route("**/api/v1/channels", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { count: channels.length, channels } })
      : route.fallback(),
  );
}

/** The instance has cast2md, and cast2md has these shows. */
export async function withShows(page: Page, shows: unknown[]) {
  await withFeatures(page, { podcasts: true, cast2md_url: "https://cast2md.invalid" });
  await page.route("**/api/v1/podcasts/feeds", (route) =>
    route.fulfill({ json: { count: shows.length, feeds: shows, cast2md_url: "https://cast2md.invalid" } }),
  );
}

export interface Recorded {
  method: string;
  path: string;
  body: unknown;
}

/** Answers matching requests with `json` and keeps what was sent. */
export async function record(page: Page, pattern: string, json: unknown): Promise<Recorded[]> {
  const calls: Recorded[] = [];
  await page.route(pattern, async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fallback();
    calls.push({
      method: request.method(),
      path: new URL(request.url()).pathname,
      body: request.postDataJSON(),
    });
    await route.fulfill({ json });
  });
  return calls;
}
