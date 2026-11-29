import type { Page } from "@playwright/test";
import { test, expect, withFeatures } from "./fixtures.ts";

// The page cast2md's "Summarize in vimmary" button opens. The fixture
// instance has no cast2md, so the flag and the episode are served here.
const episode = {
  episode_id: 113,
  feed_id: "7",
  feed_title: "Tiefenschärfe",
  title: "Episode 113: What dreams are for",
  description: "Why do we dream at all? This episode follows the research.",
  duration_seconds: 3840,
  published_at: "2026-11-28T06:00:00Z",
  status: "completed",
  source_url: "https://cast2md.invalid/episodes/113",
};

async function withEpisode(page: Page, patch: Record<string, unknown> = {}) {
  await withFeatures(page, { podcasts: true });
  await page.route("**/api/v1/podcasts/episodes/113", (route) => route.fulfill({ json: { ...episode, ...patch } }));
}

test("the handoff shows the episode and submits it at the chosen depth", async ({ page }) => {
  await withEpisode(page);
  let body: unknown = null;
  await page.route("**/api/v1/podcasts/episodes", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    body = route.request().postDataJSON();
    await route.fulfill({ status: 202, json: { id: "00000000-0000-4000-8000-000000000113", source: "podcast", status: "pending" } });
  });
  await page.goto("/podcasts/new?episode=113");

  await expect(page.getByRole("heading", { name: "Episode 113: What dreams are for", level: 1 })).toBeVisible();
  await expect(page.getByText("New summary")).toBeVisible();
  await expect(page.getByText("1 h 4 min")).toBeVisible();
  await expect(page.getByText("2026-11-28")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in cast2md" })).toHaveAttribute("href", episode.source_url);
  await expect(page.getByRole("heading", { name: "From the feed" })).toBeVisible();

  const depth = page.getByRole("group", { name: "Summary depth" });
  await expect(depth.getByRole("button", { name: "Medium" })).toHaveAttribute("aria-pressed", "true");
  await depth.getByRole("button", { name: "Long" }).click();
  await page.getByRole("button", { name: "Summarize this episode" }).click();
  await expect.poll(() => body).toEqual({ episode_id: 113, level: "deep" });
  await expect(page).toHaveURL(/\/podcast\/00000000-0000-4000-8000-000000000113$/);
});

test("an episode cast2md has not finished says so and offers no depth and no button", async ({ page }) => {
  await withEpisode(page, { status: "transcribing" });
  await page.goto("/podcasts/new?episode=113");
  await expect(page.getByRole("status")).toContainText("cast2md has not finished transcribing this episode (status: transcribing)");
  await expect(page.getByRole("group", { name: "Summary depth" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Summarize this episode" })).toHaveCount(0);
});

test("an episode summarized before opens its summary instead", async ({ page }) => {
  const list = await (await page.request.get("/api/v1/videos?source=podcast")).json();
  const id = list.videos[0].id;
  await withEpisode(page, { existing_id: id, existing_status: "completed" });
  await page.goto("/podcasts/new?episode=113");
  await expect(page).toHaveURL(new RegExp(`/podcast/${id}$`));
});

test("the handoff without an episode, and with one cast2md cannot give, says what is wrong", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/podcasts/new");
  await expect(page.getByRole("heading", { name: "No episode was given." })).toBeVisible();

  await page.route("**/api/v1/podcasts/episodes/999", (route) =>
    route.fulfill({ status: 502, json: { error: "cast2md: episode 999 not found" } }),
  );
  await page.goto("/podcasts/new?episode=999");
  await expect(page.getByRole("heading", { name: "This episode could not be read." })).toBeVisible();
  await expect(page.getByText("cast2md: episode 999 not found")).toBeVisible();
});
