import type { Page, Route } from "@playwright/test";
import { test, expect, withFeatures } from "./fixtures.ts";

// The preview fixtures: four videos and two episodes. The newest is the
// video with a structured summary; "Context cancellation" is prose.
const STRUCTURED = "Fixture: Postgres indexes in fifteen minutes";
const PROSE = "Fixture: Context cancellation in Go";
const EPISODE = "Fixture Weekly 101: Backups that restore";
const VIDEOS = [STRUCTURED, PROSE, "Fixture: Sourdough starter from scratch", "Fixture: Vortrag über Wärmepumpen"];
const EPISODES = [EPISODE, "Fixture Weekly 100: A hundred episodes"];

type Row = Record<string, unknown>;

function isList(route: Route): boolean {
  const url = new URL(route.request().url());
  return url.pathname === "/api/v1/videos" && route.request().method() === "GET";
}

// Rewrites the rows of the list answer, for states the fixtures cannot be
// relied on to have (in CI every seeded row is already read).
async function patchRows(page: Page, patch: (rows: Row[]) => Row[]) {
  await page.route("**/api/v1/videos?*", async (route) => {
    if (!isList(route)) return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    const videos = patch(body.videos);
    await route.fulfill({ response, json: { ...body, videos, count: videos.length } });
  });
}

const feed = (page: Page) => page.locator(".today-feed");

test("Today lists videos and episodes in one feed, newest first under day labels, the newest as the lead", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  // The date stands above the title in the form "Sunday · November 29".
  await expect(page.locator(".phead .label")).toHaveText(/^[A-Z][a-z]+day · [A-Z][a-z]+ \d{1,2}$/);

  await expect(feed(page).getByRole("heading", { name: STRUCTURED, level: 2 })).toBeVisible();
  for (const title of [...VIDEOS.slice(1), ...EPISODES]) {
    await expect(feed(page).getByRole("heading", { name: title, level: 3 })).toBeVisible();
  }
  // Newest first across both sources: the episode of Nov 9 sits between the
  // videos of Nov 10 and Nov 8.
  const titles = await feed(page).locator("h2:not(.rule-label), h3").allTextContents();
  expect(titles.slice(0, 3)).toEqual([STRUCTURED, EPISODE, PROSE]);
  // Five more days, each under its label.
  await expect(feed(page).locator("h2.rule-label")).toHaveCount(5);
  await expect(feed(page).locator("h2.rule-label").first()).toHaveText(/day · November 9$/);

  const episode = feed(page).getByRole("link", { name: new RegExp(EPISODE) });
  await expect(episode).toContainText("Fixture Weekly");
  await expect(episode).toContainText("Podcast · 55 min");
  await expect(episode.getByRole("img", { name: "Podcast cover" })).toBeVisible();
});

test("without cast2md the feed is videos only and has no type control", async ({ page }) => {
  await page.goto("/");
  await expect(feed(page).getByRole("heading", { name: STRUCTURED })).toBeVisible();
  await expect(feed(page).getByRole("heading", { name: /Fixture Weekly/ })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Type" })).toHaveCount(0);
});

test("the lead carries the whole in-short text, two topics and the chapters and read-time line", async ({ page }) => {
  await page.goto("/");
  const lead = feed(page).getByRole("link", { name: new RegExp(STRUCTURED) });
  await expect(lead).toContainText(
    "A B-tree index serves most queries; GIN, BRIN and partial indexes pay off for specific shapes of data. Every index costs write time and disk space, so measure with EXPLAIN before adding one and drop the ones the planner never uses.",
  );
  await expect(lead).toContainText("Fixture Engineering");
  await expect(lead).toContainText(/added \d\d:\d\d/);
  await expect(lead.locator(".chip")).toHaveText(["postgres", "databases"]);
  await expect(lead).toContainText("6 chapters · 2 min read");
  await expect(lead.getByRole("img", { name: "Video thumbnail" })).toContainText("15:12");
});

test("a row from before the structured format has the first sentence of its text as teaser", async ({ page }) => {
  await page.goto("/");
  const row = feed(page).getByRole("link", { name: new RegExp(PROSE) });
  await expect(row.locator(".feed-row-teaser")).toHaveText(
    "How context.Context carries deadlines and cancellation through a Go program.",
  );
  await expect(row).toContainText("Fixture Engineering");
  await expect(row).toContainText("· Video");
});

test("the list endpoint carries each row's teaser fields, for both sources when asked", async ({ page }) => {
  const res = await page.request.get("/api/v1/videos?source=all&status=completed&limit=50");
  const body = await res.json();
  const byTitle = Object.fromEntries(body.videos.map((v: Row) => [v.title, v]));
  expect(byTitle[STRUCTURED].in_short).toContain("A B-tree index serves most queries");
  expect(byTitle[STRUCTURED].chapter_count).toBe(6);
  expect(byTitle[STRUCTURED].read_minutes).toBe(2);
  expect(byTitle[EPISODE].chapter_count).toBe(3);
  expect(byTitle[PROSE].in_short).toBeUndefined();
  expect(byTitle[PROSE].read_minutes).toBe(1);
  // The default stays videos only.
  const videosOnly = await (await page.request.get("/api/v1/videos")).json();
  expect(videosOnly.videos.every((v: Row) => v.source === "youtube")).toBe(true);
});

test("the type control narrows the feed, drops the lead and is kept in the URL", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/");
  const type = page.getByRole("group", { name: "Type" });
  await expect(type.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");

  await type.getByRole("button", { name: "Podcasts" }).click();
  await expect(page).toHaveURL(/\?type=podcasts$/);
  await expect(type.getByRole("button", { name: "Podcasts" })).toHaveAttribute("aria-pressed", "true");
  for (const title of EPISODES) {
    await expect(feed(page).getByRole("heading", { name: title, level: 3 })).toBeVisible();
  }
  await expect(feed(page).getByRole("heading", { name: /^Fixture: / })).toHaveCount(0);
  await expect(feed(page).locator(".lead-item")).toHaveCount(0);

  await type.getByRole("button", { name: "Videos" }).click();
  await expect(page).toHaveURL(/\?type=videos$/);
  await expect(feed(page).getByRole("heading", { name: /Fixture Weekly/ })).toHaveCount(0);
  await expect(feed(page).getByRole("heading", { name: PROSE })).toBeVisible();
});

test("an unread row carries the dot and says unread; a read row says read", async ({ page }) => {
  await patchRows(page, (rows) =>
    rows.map((row) => {
      const { read_at: _read, ...unread } = row;
      return row.title === PROSE ? unread : { ...row, read_at: "2026-11-20T10:00:00Z" };
    }),
  );
  await page.goto("/");
  const unread = feed(page).getByRole("link", { name: new RegExp(PROSE) });
  await expect(unread).toContainText("· Video · unread");
  await expect(unread.locator(".unread-dot")).toHaveCount(1);
  const read = feed(page).getByRole("link", { name: /Sourdough starter/ });
  await expect(read).toContainText("· Video · read");
  await expect(read.locator(".unread-dot")).toHaveCount(0);
  await expect(feed(page).locator(".lead-item .unread-dot")).toHaveCount(0);
});

test("the status line counts today's summaries, the inbox and failed rows, and links the two that need attention", async ({ page }) => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T00:00:00Z`;
  await page.route("**/api/v1/stats*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, by_status: { completed: 544, failed: 8 }, daily_activity: [{ date: today, count: 1 }] },
    });
  });
  await page.route("**/api/v1/inbox?*", (route) => route.fulfill({ json: { items: [], total: 7 } }));
  await page.goto("/");

  const status = page.locator(".phead-status");
  await expect(status).toContainText("1 new summary");
  await expect(status.getByRole("link", { name: "7 in the inbox" })).toHaveAttribute("href", "/inbox");
  await expect(status.getByRole("link", { name: "8 failed" })).toHaveAttribute("href", "/inbox?view=failed");
  await expect(status).toContainText("544 in library");
});

test("with nothing waiting and nothing failed the status line has neither link", async ({ page }) => {
  await page.route("**/api/v1/inbox?*", (route) => route.fulfill({ json: { items: [], total: 0 } }));
  await page.goto("/");
  const status = page.locator(".phead-status");
  await expect(status).toContainText(/\d+ new summar/);
  await expect(status).toContainText("4 in library");
  await expect(status.getByRole("link")).toHaveCount(0);
});

test("Earlier days asks for the next rows and goes away when all are loaded", async ({ page }) => {
  const limits: string[] = [];
  await page.route("**/api/v1/videos?*", async (route) => {
    if (!isList(route)) return route.fallback();
    const limit = new URL(route.request().url()).searchParams.get("limit") ?? "";
    limits.push(limit);
    const response = await route.fetch();
    const body = await response.json();
    // Pretend the library is longer than one load until 40 rows were asked for.
    await route.fulfill({ response, json: { ...body, total: limit === "20" ? 30 : body.videos.length } });
  });
  await page.goto("/");
  const more = page.getByRole("button", { name: "Earlier days" });
  await expect(more).toBeVisible();
  await more.click();
  await expect.poll(() => limits).toContain("40");
  await expect(more).toHaveCount(0);
});

test("the rail lists the top channels and topics with their counts and links into the library", async ({ page }) => {
  await page.goto("/");
  const rail = page.getByRole("complementary", { name: "Filters" });
  const channel = rail.getByRole("link", { name: /Fixture Engineering/ });
  await expect(channel).toHaveAttribute("href", "/library?channel=Fixture%20Engineering");
  await expect(channel).toContainText("2");
  await expect(rail.getByRole("link", { name: "All channels" })).toHaveAttribute("href", "/channels");
  // Five topics at most, whatever the library has.
  await expect(rail.locator(".today-facet.is-topic")).toHaveCount(5);
  await expect(rail.locator(".today-facet.is-topic").first()).toHaveAttribute("href", /^\/library\?topic=/);
  await expect(rail.getByRole("link", { name: "All topics" })).toHaveAttribute("href", "/library");
});

test("a row opens the reading view, and its back link returns to Today", async ({ page }) => {
  await page.goto("/");
  await feed(page).getByRole("link", { name: new RegExp(PROSE) }).click();
  await expect(page).toHaveURL(/\/video\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: PROSE, level: 1 })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Today" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
});

test("an empty library says so, and Add a URL asks the shell for the Add popover", async ({ page }) => {
  await patchRows(page, () => []);
  await page.route("**/api/v1/videos?*", async (route) => {
    if (!isList(route)) return route.fallback();
    await route.fulfill({ json: { total: 0, count: 0, videos: [] } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No summaries yet.", level: 3 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Set up Karakeep" })).toHaveAttribute("href", "/settings?tab=karakeep");
  await expect(feed(page).getByRole("link", { name: "Inbox" })).toHaveAttribute("href", "/inbox");

  await page.evaluate(() => {
    window.addEventListener("vimmary:add", () => document.body.setAttribute("data-add-asked", "1"));
  });
  await page.getByRole("button", { name: "Add a URL" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-add-asked", "1");
  await expect(page.getByRole("dialog", { name: "Add" }).getByLabel("YouTube URL")).toBeFocused();
});

test("while the feed loads the frame is painted and placeholders stand for the rows", async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/v1/videos?*", async (route) => {
    if (!isList(route)) return route.fallback();
    await held;
    await route.fallback();
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  const loading = page.getByLabel("Loading summaries");
  await expect(loading).toHaveAttribute("aria-busy", "true");
  await expect(loading.locator(".skel").first()).toBeVisible();
  await expect(page.getByText("Loading…")).toHaveCount(0);
  release();
  await expect(feed(page).getByRole("heading", { name: STRUCTURED })).toBeVisible();
  await expect(page.getByLabel("Loading summaries")).toHaveCount(0);
});

test("a feed that cannot be fetched costs the feed a row with Retry; the page stays", async ({ page }) => {
  let down = true;
  await page.route("**/api/v1/videos?*", async (route) => {
    if (!isList(route) || !down) return route.fallback();
    await route.fulfill({ status: 502, json: { error: "list failed" } });
  });
  await page.goto("/");
  const banner = page.getByRole("status").filter({ hasText: "vimmary cannot be reached." });
  await expect(banner).toContainText("GET /api/v1/videos · list failed");
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Filters" }).getByRole("link", { name: "All channels" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No summaries yet." })).toHaveCount(0);

  down = false;
  await banner.getByRole("button", { name: "Retry" }).click();
  await expect(feed(page).getByRole("heading", { name: STRUCTURED })).toBeVisible();
  await expect(banner).toHaveCount(0);
});

test("the share target's answer is shown on Today and taken out of the URL", async ({ page }) => {
  await page.goto("/?submitted=fxTalk00001");
  await expect(page.getByRole("status").filter({ hasText: "Queued." })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/?submit_error=invalid_url");
  await expect(page.getByRole("status").filter({ hasText: "That link carries no YouTube video ID." })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("the old list lives on at /library with its filters, and leads on to the episode list", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/library?topic=postgres");
  await expect(page.getByRole("heading", { name: STRUCTURED })).toBeVisible();
  await expect(page.getByRole("heading", { name: PROSE })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Library" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Podcasts" })).toHaveCount(0);
  await page.getByRole("link", { name: /Podcast episodes/ }).click();
  await expect(page).toHaveURL(/\/podcasts$/);
  await expect(page.getByRole("heading", { name: new RegExp(EPISODE) })).toBeVisible();
});

test("on a phone the type control and a Filters button stand above the feed, and rows keep a small thumbnail", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withFeatures(page, { podcasts: true });
  await page.goto("/");

  const tabs = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Today", /Inbox/, "Library", "Channels"]) {
    await expect(tabs.getByRole("link", { name })).toBeVisible();
  }

  const type = page.getByRole("group", { name: "Type" });
  const lead = feed(page).locator(".lead-item");
  expect((await type.boundingBox())!.y).toBeLessThan((await lead.boundingBox())!.y);

  const filters = page.getByRole("button", { name: "Filters" });
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("link", { name: "All channels" })).toBeHidden();
  await filters.click();
  await expect(filters).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("link", { name: "All channels" })).toBeVisible();
  await filters.click();
  await expect(page.getByRole("link", { name: "All channels" })).toBeHidden();

  // The lead stacks; a row keeps its thumbnail beside the title and runs the
  // teaser under both.
  const leadArt = await lead.locator(".thumb").boundingBox();
  expect(leadArt!.width).toBeGreaterThan(340);
  const row = feed(page).getByRole("link", { name: new RegExp(PROSE) });
  const art = await row.locator(".thumb").boundingBox();
  expect(Math.round(art!.width)).toBe(112);
  const teaser = await row.locator(".feed-row-teaser").boundingBox();
  expect(teaser!.y).toBeGreaterThanOrEqual(art!.y + art!.height);
  expect(Math.round(teaser!.x)).toBe(Math.round(art!.x));

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
