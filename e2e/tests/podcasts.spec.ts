import { test, expect } from "./fixtures.ts";
import { record, show, withShows } from "./subscriptions.ts";

// The instance under test has no cast2md, so every test here puts the answers
// of one that has in place: the feature flag and cast2md's shows.

const shows = () => [
  show(1, "Tiefenschärfe", { detail_level: "deep" }),
  show(2, "Lage der Nation", { last_error: "cast2md answered 502 Bad Gateway.", initial_backfill: 3 }),
  show(3, "Logbuch:Netzpolitik", { initialized: false, last_polled_at: undefined, summarized_count: 0 }),
  show(4, "Hard Fork", { episode_count: 41, completed_count: 41, transcribable_count: 0, detail_level: "short" }),
  show(5, "Darknet Diaries", {
    subscribed: false,
    episode_count: 160,
    completed_count: 22,
    transcribable_count: 138,
    summarized_count: 0,
    initial_backfill: 5,
  }),
  show(6, "The Changelog", {
    subscribed: false,
    episode_count: 610,
    completed_count: 0,
    transcribable_count: 610,
    summarized_count: 0,
  }),
];

const PATH = "/podcasts";

test("the shows view lists subscribed and unsubscribed shows with their states", async ({ page }) => {
  await withShows(page, shows());
  await page.goto(PATH);
  await expect(page.getByRole("heading", { name: "Podcasts", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Channels", exact: true }).first()).toHaveAttribute("href", "/channels");
  await expect(page.getByText("4 subscribed")).toBeVisible();
  await expect(page.getByText("2 more in cast2md")).toBeVisible();
  await expect(page.getByRole("link", { name: "1 poll failed" })).toHaveAttribute("href", "#show-2");
  await expect(page.getByRole("heading", { name: "Subscribed · 4" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In cast2md, not subscribed · 2" })).toBeVisible();

  const row = (name: string) => page.locator("li").filter({ has: page.getByRole("heading", { name, level: 3 }) });
  await expect(row("Tiefenschärfe")).toContainText(/148 of 212 transcribed in cast2md · 31 summarized here · polled/);
  await expect(row("Tiefenschärfe").getByRole("button", { name: "Long" })).toHaveAttribute("aria-pressed", "true");
  await expect(row("Lage der Nation").getByRole("alert")).toContainText(
    "Last poll failed: cast2md answered 502 Bad Gateway. The poller tries again next interval.",
  );
  await expect(row("Logbuch:Netzpolitik")).toContainText("never polled");
  await expect(row("Logbuch:Netzpolitik")).toContainText("The first poll has not completed.");
  await expect(row("Hard Fork").getByRole("button", { name: /Transcribe all/ })).toBeDisabled();
  await expect(row("Tiefenschärfe").getByRole("link", { name: "Tiefenschärfe" })).toHaveAttribute(
    "href",
    "/library?type=podcasts&channel=Tiefensch%C3%A4rfe",
  );
});

test("the subscribe form sends show, depth and the number to summarize now", async ({ page }) => {
  await withShows(page, shows());
  const calls = await record(page, "**/api/v1/podcasts/feeds/*", {});
  await page.goto(PATH);
  const form = page.getByRole("form", { name: "Subscribe to a show" });
  await expect(form.getByLabel("Show in cast2md")).toContainText("Darknet Diaries · 22 of 160 transcribed");
  await form.getByLabel("Show in cast2md").selectOption({ label: "The Changelog · 0 of 610 transcribed" });
  await form.getByRole("group", { name: "Summary depth" }).getByRole("button", { name: "Long" }).click();
  await form.getByLabel("Summarize now").selectOption("10");
  await form.getByRole("button", { name: "Subscribe" }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toEqual({
    method: "PUT",
    path: "/api/v1/podcasts/feeds/6",
    body: { enabled: true, detail_level: "deep", initial_backfill: 10 },
  });
});

test("depth, the on-subscribe count and Unsubscribe each update the subscription", async ({ page }) => {
  await withShows(page, shows());
  const calls = await record(page, "**/api/v1/podcasts/feeds/*", {});
  await page.goto(PATH);
  const row = page.locator("#show-2");
  await row.getByRole("group", { name: "Depth" }).getByRole("button", { name: "Short" }).click();
  await expect.poll(() => calls.length).toBe(1);
  await row.getByLabel("On subscribe").selectOption("25");
  await expect.poll(() => calls.length).toBe(2);
  await row.getByRole("button", { name: "Unsubscribe from Lage der Nation" }).click();
  await expect.poll(() => calls.length).toBe(3);
  expect(calls.map((c) => c.body)).toEqual([
    { enabled: true, detail_level: "short" },
    { enabled: true, detail_level: "medium", initial_backfill: 25 },
    { enabled: false, detail_level: "medium" },
  ]);
  expect(new Set(calls.map((c) => `${c.method} ${c.path}`))).toEqual(new Set(["PUT /api/v1/podcasts/feeds/2"]));
});

test("Backfill posts the chosen size and reports the outcome", async ({ page }) => {
  await withShows(page, shows());
  const calls = await record(page, "**/api/v1/podcasts/feeds/*/backfill", { queued: 3, skipped: 2 });
  await page.goto(PATH);
  const row = page.locator("#show-1");
  await row.getByLabel("Backfill size").selectOption("25");
  await row.getByRole("button", { name: "Backfill" }).click();
  await expect(row.getByRole("status")).toHaveText("Backfill: 3 queued · 2 skipped");
  expect(calls).toEqual([{ method: "POST", path: "/api/v1/podcasts/feeds/1/backfill", body: { limit: 25 } }]);
});

test("Summarize all and Transcribe all ask in place before they run", async ({ page }) => {
  await withShows(page, shows());
  const summarize = await record(page, "**/api/v1/podcasts/feeds/*/summarize-all", { queued: 117, skipped: 31 });
  const transcribe = await record(page, "**/api/v1/podcasts/feeds/*/transcribe-all", { queued: 64, skipped: 0 });
  await page.goto(PATH);
  const row = page.locator("#show-1");

  await row.getByRole("button", { name: "Summarize all 148" }).click();
  const ask = row.getByRole("group", { name: "Confirm summarize all" });
  await expect(ask).toContainText("148 episodes have a transcript in cast2md. Each one costs a model call.");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  expect(summarize).toEqual([]);

  await row.getByRole("button", { name: "Summarize all 148" }).click();
  await ask.getByRole("button", { name: "Go ahead" }).click();
  await expect(row.getByRole("status")).toHaveText("Summarize all: 117 queued · 31 already done");
  expect(summarize.map((c) => c.path)).toEqual(["/api/v1/podcasts/feeds/1/summarize-all"]);

  await row.getByRole("button", { name: "Transcribe all 64" }).click();
  const askTranscribe = row.getByRole("group", { name: "Confirm transcribe all" });
  await expect(askTranscribe).toContainText("cast2md downloads and transcribes 64 episodes.");
  await askTranscribe.getByRole("button", { name: "Go ahead" }).click();
  await expect(row.getByText("Transcribe all: 64 queued in cast2md · 0 skipped")).toBeVisible();
  expect(transcribe.map((c) => c.path)).toEqual(["/api/v1/podcasts/feeds/1/transcribe-all"]);
});

test("a show that is not subscribed can be summarized without subscribing, or subscribed from its row", async ({
  page,
}) => {
  await withShows(page, shows());
  const backfill = await record(page, "**/api/v1/podcasts/feeds/*/backfill", { queued: 5, skipped: 0 });
  const subscribe = await record(page, "**/api/v1/podcasts/feeds/*", {});
  await page.goto(PATH);
  const row = page.locator("li").filter({ hasText: "Darknet Diaries" }).last();
  await expect(row).toContainText("22 of 160 transcribed in cast2md · 0 summarized here");
  await expect(row.getByRole("button", { name: "Backfill" })).toBeHidden();
  await row.getByText("Summarize without subscribing").click();
  await row.getByRole("button", { name: "Backfill" }).click();
  await expect(row.getByRole("status")).toHaveText("Backfill: 5 queued · 0 skipped");
  expect(backfill.map((c) => c.path)).toEqual(["/api/v1/podcasts/feeds/5/backfill"]);

  await row.getByRole("button", { name: "Subscribe to Darknet Diaries" }).click();
  await expect.poll(() => subscribe.length).toBe(1);
  expect(subscribe[0]).toEqual({
    method: "PUT",
    path: "/api/v1/podcasts/feeds/5",
    body: { enabled: true, detail_level: "medium", initial_backfill: 5 },
  });
});

test("the rail carries the episode figures and the podcast Atom feed", async ({ page }) => {
  await withShows(page, shows());
  await page.goto(PATH);
  const rail = page.getByRole("complementary", { name: "About podcasts" });
  // The fixtures hold two episodes, 3320 s and 2710 s long.
  await expect(rail.locator("dd").first()).toHaveText("2");
  await expect(rail.locator("dd").nth(1)).toHaveText("2 h");
  await expect(page.getByText("2 episodes · 2 h")).toBeVisible();
  await expect(rail.getByRole("link", { name: "Open the podcast feed" })).toHaveAttribute(
    "href",
    /\/feed\/atom\/.+\/podcasts$/,
  );
  await expect(rail).toContainText("Transcribe all is the one action that makes cast2md work.");
});

test("a cast2md that does not answer costs the list, not the page", async ({ page }) => {
  await withShows(page, []);
  await page.route("**/api/v1/podcasts/feeds", (route) =>
    route.fulfill({ status: 502, json: { error: "cast2md answered 502 Bad Gateway" } }),
  );
  await page.goto(PATH);
  await expect(page.getByRole("heading", { name: "Podcasts", level: 1 })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("502");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "About podcasts" })).toBeVisible();
});

test("the shows view fits a phone without scrolling sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withShows(page, shows());
  await page.goto(PATH);
  await expect(page.getByRole("heading", { name: "Subscribed · 4" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
