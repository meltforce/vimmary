import type { Page } from "@playwright/test";
import { test, expect, withFeatures } from "./fixtures.ts";

// The fixture instance has no cast2md, so Stats counts the four fixture
// videos: internal/storage/fixtures/preview.json.

const figure = (page: Page, label: string) =>
  page.locator(".stats-hero > div").filter({ has: page.getByText(label, { exact: true }) }).locator(".stats-value");

test("Stats shows the figures, thirty daily bars and the top tables of the fixture videos", async ({ page }) => {
  await page.goto("/stats");
  await expect(page.getByRole("heading", { name: "Stats", level: 1 })).toBeVisible();
  await expect(figure(page, "Summaries")).toHaveText("4");
  await expect(figure(page, "Completed")).toHaveText("100%");
  await expect(figure(page, "Runtime")).toContainText("watched");
  await expect(figure(page, "Saved")).toContainText("vs 1×");

  const days = page.getByRole("region", { name: "Last 30 days" });
  await expect(days.locator(".stats-chart > div")).toHaveCount(30);
  await expect(days.locator(".stats-axis")).toContainText("Today");

  const status = page.getByRole("region", { name: "By status" });
  await expect(status.getByRole("row", { name: /done/ })).toContainText("4");

  const channels = page.getByRole("region", { name: "Top channels" });
  await expect(channels.getByRole("link", { name: "Fixture Engineering" })).toHaveAttribute(
    "href",
    "/library?channel=Fixture%20Engineering",
  );
  await expect(channels.getByRole("row", { name: /Fixture Engineering/ })).toContainText("2");
  const topics = page.getByRole("region", { name: "Top topics" });
  await expect(topics.getByRole("link", { name: "postgres" })).toHaveAttribute("href", "/library?topic=postgres");

  // Without cast2md there is no scope control, and the page says so.
  await expect(page.getByRole("group", { name: "Scope" })).toHaveCount(0);
  await expect(page.getByText("Without cast2md the scope control is absent")).toBeVisible();
});

test("with podcasts configured the scope control narrows every figure to one source", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/stats");
  const scope = page.getByRole("group", { name: "Scope" });
  await expect(scope.getByRole("button", { name: "Everything" })).toHaveAttribute("aria-pressed", "true");
  await expect(figure(page, "Summaries")).toHaveText("6");

  const podcastStats = page.waitForRequest((r) => r.url().includes("/api/v1/stats?source=podcast"));
  await scope.getByRole("button", { name: "Podcasts" }).click();
  await podcastStats;
  await expect(scope.getByRole("button", { name: "Podcasts" })).toHaveAttribute("aria-pressed", "true");
  await expect(figure(page, "Summaries")).toHaveText("2");
  await expect(page.getByRole("region", { name: "Top channels" }).getByRole("link", { name: "Fixture Weekly" })).toBeVisible();

  await scope.getByRole("button", { name: "Videos" }).click();
  await expect(figure(page, "Summaries")).toHaveText("4");
});

test("/api/v1/stats reports the tokens of the stored summaries, per source", async ({ request }) => {
  const all = await (await request.get("/api/v1/stats?source=all")).json();
  const videos = await (await request.get("/api/v1/stats?source=youtube")).json();
  const podcasts = await (await request.get("/api/v1/stats?source=podcast")).json();
  for (const s of [all, videos, podcasts]) {
    expect(typeof s.summary_tokens.input).toBe("number");
    expect(typeof s.summary_tokens.output).toBe("number");
  }
  // Every fixture row carries a summary, so each source counts at least its rows.
  expect(videos.summary_tokens.summaries).toBeGreaterThanOrEqual(4);
  expect(podcasts.summary_tokens.summaries).toBeGreaterThanOrEqual(2);
  expect(all.summary_tokens.summaries).toBe(videos.summary_tokens.summaries + podcasts.summary_tokens.summaries);
});

// What the fixtures cannot produce: failed rows and token counts above zero.
async function withStats(page: Page, patch: Record<string, unknown>) {
  await page.route("**/api/v1/stats*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), ...patch } });
  });
}

test("Stats states the token totals in compact form", async ({ page }) => {
  await withStats(page, { summary_tokens: { input: 1_540_000, output: 310_400, summaries: 544 } });
  await page.goto("/stats");
  await expect(page.locator(".stats-foot")).toContainText("544 stored summaries");
  await expect(page.getByTestId("tokens-in")).toHaveText("1.5M");
  await expect(page.getByTestId("tokens-out")).toHaveText("310.4k");
});

test("failed rows are listed with their reason, and Retry all queues them", async ({ page }) => {
  await withStats(page, { total_count: 6, by_status: { completed: 4, failed: 2 } });
  await page.route("**/api/v1/videos?status=failed*", (route) =>
    route.fulfill({
      json: {
        total: 2,
        videos: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            youtube_id: "failed00001",
            source: "youtube",
            title: "A talk that did not finish",
            channel: "Fixture Engineering",
            status: "failed",
            error_message: "claude: 529 overloaded",
            created_at: "2026-11-12T10:00:00Z",
          },
          {
            id: "22222222-2222-4222-8222-222222222222",
            youtube_id: "",
            source: "podcast",
            title: "An episode without a transcript",
            channel: "Fixture Weekly",
            status: "failed",
            error_message: "cast2md: transcript not found",
            created_at: "2026-11-11T10:00:00Z",
          },
        ],
      },
    }),
  );
  let retried = false;
  await page.route("**/api/v1/videos/retry-all", async (route) => {
    retried = true;
    await route.fulfill({ json: { retried: 2 } });
  });

  await page.goto("/stats");
  await expect(page.getByRole("region", { name: "By status" }).getByRole("link", { name: "failed" })).toHaveAttribute(
    "href",
    "/inbox?view=failed",
  );
  const failed = page.getByRole("region", { name: "Failed" });
  await expect(failed.getByRole("link", { name: "A talk that did not finish" })).toHaveAttribute(
    "href",
    "/video/11111111-1111-4111-8111-111111111111",
  );
  await expect(failed.getByRole("link", { name: "An episode without a transcript" })).toHaveAttribute(
    "href",
    "/podcast/22222222-2222-4222-8222-222222222222",
  );
  await expect(failed.getByRole("row", { name: /A talk that did not finish/ })).toContainText("claude: 529 overloaded");
  await expect(failed.getByRole("row", { name: /An episode without/ })).toContainText("Fixture Weekly · Podcast");

  await failed.getByRole("button", { name: "Retry all 2 failed" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 videos queued for retry." })).toBeVisible();
  expect(retried).toBe(true);
});

test("a failing stats query costs the figures, not the page", async ({ page }) => {
  let fail = true;
  await page.route("**/api/v1/stats*", async (route) => {
    if (fail) await route.fulfill({ status: 502, json: { error: "database unreachable" } });
    else await route.continue();
  });
  await page.goto("/stats");
  await expect(page.getByRole("heading", { name: "Stats", level: 1 })).toBeVisible();
  const alert = page.getByRole("alert");
  // The query retries before it gives up.
  await expect(alert).toContainText("database unreachable", { timeout: 20_000 });
  fail = false;
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(figure(page, "Summaries")).toHaveText("4");
});

test("Stats fits a phone without scrolling sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/stats");
  await expect(figure(page, "Summaries")).toHaveText("4");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
