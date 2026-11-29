import type { Page } from "@playwright/test";
import { test, expect, withFeatures } from "./fixtures.ts";

// The preview fixtures: internal/storage/fixtures/preview.json. "index" stands
// seventeen times in the Postgres video, "backup" in both podcast episodes.
const POSTGRES = "Fixture: Postgres indexes in fifteen minutes";
const EPISODES = ["Fixture Weekly 101: Backups that restore", "Fixture Weekly 100: A hundred episodes"];

const results = (page: Page) => page.locator(".lib-feed");
const hits = (page: Page) => results(page).getByRole("article");
const rail = (page: Page) => page.getByRole("complementary", { name: "Search filters" });
const headerField = (page: Page) => page.getByRole("searchbox", { name: "Search", exact: true });
const pageField = (page: Page) => page.getByRole("searchbox", { name: "Search the library" });

// Every search request the page makes, so a test can say what the API was asked.
function searchRequests(page: Page): URL[] {
  const seen: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/search") seen.push(url);
  });
  return seen;
}

// Changes the search answer on its way to the page.
async function patchSearch(page: Page, patch: (body: any, url: URL) => any) {
  await page.route(/\/api\/v1\/search\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: patch(body, new URL(route.request().url())) ?? body });
  });
}

test("a search shows the query as the heading, the totals, and only the matching items", async ({ page }) => {
  const requests = searchRequests(page);
  await page.goto("/search?q=index");
  await expect(page.getByRole("heading", { name: "“index”", level: 1 })).toBeVisible();
  await expect(hits(page)).toHaveCount(1);
  await expect(hits(page).getByRole("heading", { level: 2 })).toHaveText(POSTGRES);
  await expect(page.locator(".phead-status")).toContainText(/1 item · \d+ mentions/);
  await expect(page.locator(".phead-status")).toContainText(/1 by keyword, \d+ by meaning/);
  await expect(results(page)).toContainText("1 of 1 item");
  await expect(hits(page)).toContainText("summary + transcript · 17 passages");
  await expect(page).toHaveTitle("“index” — vimmary");
  // The page asks for passages, and without cast2md for videos only.
  expect(requests[0].searchParams.get("passages")).toBe("4");
  expect(requests[0].searchParams.get("source")).toBe("youtube");
});

test("a result's title opens its reading view", async ({ page }) => {
  await page.goto("/search?q=index");
  await hits(page).getByRole("link", { name: POSTGRES }).click();
  await expect(page).toHaveURL(/\/video\/[0-9a-f-]{36}$/);
});

test("a passage is labelled by its place and has the term marked", async ({ page }) => {
  await page.goto("/search?q=index");
  const passages = hits(page).getByRole("listitem");
  await expect(passages).toHaveCount(4);
  await expect(passages.nth(0)).toContainText("Summary · In short");
  await expect(passages.nth(1)).toContainText("Summary · Key point");
  await expect(passages.nth(0).locator("mark").first()).toHaveText("index");
  await expect(passages.nth(1).locator("mark")).toHaveText(["index"]);
  await expect(passages.nth(1)).toContainText("A multi-column index works from its leading column.");
});

test("a passage with a timestamp opens the reader's player at that second, one without opens the summary", async ({ page }) => {
  await page.goto("/search?q=index");
  const timed = hits(page).getByRole("link", { name: "Play from 2:40" });
  await expect(timed).toHaveText("2:40");
  await expect(timed).toHaveAttribute("href", /^\/video\/[0-9a-f-]{36}\?watch=1&t=160$/);
  const untimed = hits(page).getByRole("link", { name: "Open the summary at In short" });
  await expect(untimed).toHaveText("Read");
  await expect(untimed).toHaveAttribute("href", /^\/video\/[0-9a-f-]{36}$/);

  await timed.click();
  await expect(page).toHaveURL(/\/video\/[0-9a-f-]{36}\?watch=1&t=160$/);
  await expect(page.getByRole("heading", { name: POSTGRES, level: 1 })).toBeVisible();
});

test("N more passages loads every passage of the item from the passages endpoint", async ({ page }) => {
  const asked: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/passages")) asked.push(url);
  });
  await page.goto("/search?q=index");
  const more = hits(page).getByRole("button", { name: "13 more passages in this video" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(hits(page).getByRole("listitem")).toHaveCount(17);
  expect(asked).toHaveLength(1);
  expect(asked[0].searchParams.get("q")).toBe("index");
  await hits(page).getByRole("button", { name: "Fewer passages" }).click();
  await expect(hits(page).getByRole("listitem")).toHaveCount(4);
});

test("the term card gives the term's figures and its topics, and no co-occurring terms", async ({ page }) => {
  await page.goto("/search?q=index");
  const card = rail(page).getByRole("region", { name: "index" });
  await expect(card).toContainText("In your library");
  await expect(card.locator("dt")).toHaveText(["In summaries", "In transcripts", "By meaning only", "First seen", "Most from"]);
  await expect(card.locator("dd").nth(0)).toHaveText("1 item · 21");
  await expect(card.locator("dd").nth(1)).toHaveText("1 item · 10");
  await expect(card.locator("dd").nth(4)).toHaveText("Fixture Engineering · 1");
  await expect(card.getByRole("link", { name: /^postgres/ })).toHaveAttribute("href", "/library?topic=postgres");
  await expect(page.getByText("Often next to")).toHaveCount(0);
});

test("Matched in narrows the search to transcripts and lives in the URL", async ({ page }) => {
  const requests = searchRequests(page);
  await page.goto("/search?q=index");
  await rail(page).getByRole("group", { name: "Matched in" }).getByRole("button", { name: "Transcript" }).click();
  await expect(page).toHaveURL(/\/search\?q=index&where=transcript$/);
  await expect.poll(() => requests.some((u) => u.searchParams.get("where") === "transcript")).toBe(true);
  await expect(hits(page).locator(".hit-label")).toHaveText(["Transcript", "Transcript", "Transcript", "Transcript"]);
  await expect(results(page).getByRole("button", { name: "Remove filter: In transcripts" })).toBeVisible();
  // The summary was not looked at, so the page does not claim it lacks the word.
  await expect(hits(page)).toContainText("transcript · 6 passages");
  await expect(hits(page)).not.toContainText("The summary does not use the word");
  // The URL alone restores the filter.
  await page.goto("/search?q=index&where=summary");
  await expect(rail(page).getByRole("group", { name: "Matched in" }).getByRole("button", { name: "Summary" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(hits(page).locator(".hit-label").first()).toHaveText(/^Summary/);
});

test("with podcasts the search covers both sources, and Type narrows it", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  const requests = searchRequests(page);
  await page.goto("/search?q=time");
  await expect(hits(page)).toHaveCount(3);
  expect(requests[0].searchParams.get("source")).toBe("all");
  await rail(page).getByRole("group", { name: "Type" }).getByRole("button", { name: "Podcasts" }).click();
  await expect(page).toHaveURL(/\/search\?q=time&type=podcasts$/);
  await expect(hits(page)).toHaveCount(1);
  await expect(hits(page).getByRole("heading", { level: 2 })).toHaveText(/^Fixture Weekly/);
  await expect(hits(page)).toContainText("Podcast");
});

test("without cast2md the search has no Type filter", async ({ page }) => {
  await page.goto("/search?q=index");
  await expect(rail(page).getByRole("group", { name: "Matched in" })).toBeVisible();
  await expect(rail(page).getByRole("group", { name: "Type" })).toHaveCount(0);
});

test("Order sorts by newest and lives in the URL", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  const requests = searchRequests(page);
  await page.goto("/search?q=backup");
  await rail(page).getByRole("group", { name: "Order" }).getByRole("button", { name: "Newest" }).click();
  await expect(page).toHaveURL(/\/search\?q=backup&sort=newest$/);
  await expect.poll(() => requests.some((u) => u.searchParams.get("sort") === "newest")).toBe(true);
  await expect(hits(page).getByRole("heading", { level: 2 })).toHaveText(EPISODES);
});

test("a channel of the results narrows the search to it, and its chip removes it again", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/search?q=time");
  await expect(hits(page)).toHaveCount(3);
  await rail(page).getByRole("button", { name: /^F Fixture Weekly|^Fixture Weekly/ }).click();
  await expect(page).toHaveURL(/\/search\?q=time&channel=Fixture\+Weekly$/);
  await expect(hits(page)).toHaveCount(1);
  await expect(rail(page).getByRole("button", { name: /Fixture Weekly/ })).toHaveAttribute("aria-pressed", "true");
  await results(page).getByRole("button", { name: "Remove filter: Fixture Weekly" }).click();
  await expect(page).toHaveURL(/\/search\?q=time$/);
  await expect(hits(page)).toHaveCount(3);
});

test("Show N more items asks for ten more results", async ({ page }) => {
  await patchSearch(page, (body, url) =>
    url.searchParams.get("limit") === "5" ? { ...body, total_items: 14, has_more: true } : { ...body, total_items: 14, has_more: false },
  );
  const requests = searchRequests(page);
  await page.goto("/search?q=index");
  await expect(results(page)).toContainText("1 of 14 items");
  await results(page).getByRole("button", { name: "Show 10 more items" }).click();
  await expect.poll(() => requests.some((u) => u.searchParams.get("limit") === "15")).toBe(true);
  await expect(results(page).getByRole("button", { name: /Show \d+ more items/ })).toHaveCount(0);
});

test("a search without a match says so, and Clear filters drops the filters but keeps the query", async ({ page }) => {
  await page.goto("/search?q=zzzzqq&where=summary");
  await expect(page.getByRole("heading", { name: "Nothing matches “zzzzqq”.", level: 3 })).toBeVisible();
  await expect(hits(page)).toHaveCount(0);
  await expect(pageField(page)).toHaveValue("zzzzqq");
  await expect(results(page).getByRole("link", { name: "Browse the library" })).toHaveAttribute("href", "/library");
  await results(page).getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/search\?q=zzzzqq$/);
  await expect(page.getByRole("heading", { name: "Nothing matches “zzzzqq”." })).toBeVisible();
  await expect(results(page).getByRole("button", { name: "Clear filters" })).toHaveCount(0);
});

test("a warning from the search is shown as a notice above the results", async ({ page }) => {
  await patchSearch(page, (body) => ({ ...body, warnings: ["Semantic search temporarily unavailable. Results from keyword search only."] }));
  await page.goto("/search?q=index");
  const notice = page.locator(".notice").filter({ hasText: "Semantic search temporarily unavailable." });
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute("role", "status");
  await expect(hits(page)).toHaveCount(1);
});

test("a hit by meaning says so and has no passages; a transcript-only hit says the summary lacks the word", async ({ page }) => {
  await patchSearch(page, (body) => {
    const [hit] = body.results;
    return {
      ...body,
      count: 2,
      total_items: 2,
      by_meaning: 1,
      results: [
        { ...hit, matched_in: "transcript", passage_count: 1, passages: hit.passages.filter((p: any) => p.kind !== "transcript").slice(0, 1).map((p: any) => ({ ...p, kind: "transcript" })) },
        { ...hit, id: "00000000-0000-4000-8000-000000000001", title: "Related talk", match_type: "semantic", matched_in: "none", passage_count: 0, passages: [] },
      ],
    };
  });
  await page.goto("/search?q=index");
  await expect(hits(page).nth(0)).toContainText("transcript only · 1 passage");
  await expect(hits(page).nth(0)).toContainText("The summary does not use the word; the video says it at these points.");
  await expect(hits(page).nth(1)).toContainText("related by meaning");
  await expect(hits(page).nth(1).getByRole("listitem")).toHaveCount(0);
  await expect(rail(page).locator("dd").nth(2)).toHaveText("1 item");
});

test("while a search runs the page shows a skeleton, and a failed search an error with Retry", async ({ page }) => {
  let fail = true;
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/api\/v1\/search\?/, async (route) => {
    if (fail) {
      await held;
      await route.fulfill({ status: 500, json: { error: "search is away" } });
    } else {
      await route.continue();
    }
  });
  await page.goto("/search?q=index");
  await expect(page.getByLabel("Searching")).toHaveAttribute("aria-busy", "true");
  release();
  const alert = results(page).getByRole("alert");
  await expect(alert).toBeVisible({ timeout: 20_000 });
  fail = false;
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(hits(page)).toHaveCount(1);
});

test("Clear search leads back to the Library", async ({ page }) => {
  await page.goto("/search?q=index");
  await page.getByRole("link", { name: "Clear search" }).click();
  await expect(page).toHaveURL(/\/library$/);
});

test("the Search view without a query offers its own field, which runs the search", async ({ page }) => {
  await page.goto("/search");
  await expect(page.getByRole("heading", { name: "Search", level: 1 })).toBeVisible();
  await expect(pageField(page)).toBeFocused();
  await pageField(page).fill("sourdough");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=sourdough$/);
  await expect(hits(page).getByRole("heading", { level: 2 })).toHaveText("Fixture: Sourdough starter from scratch");
});

test("on a phone the Search view has its own field, stacked passages and a Filters button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/search?q=index");
  await expect(headerField(page)).toBeHidden();
  await expect(pageField(page)).toBeVisible();
  await expect(pageField(page)).toHaveValue("index");
  await expect(hits(page)).toHaveCount(1);

  // The timestamp stands above its passage instead of beside it.
  const row = hits(page).getByRole("listitem").nth(1);
  const jump = (await row.getByRole("link").boundingBox())!;
  const text = (await row.locator("p").boundingBox())!;
  expect(jump.y + jump.height).toBeLessThanOrEqual(text.y);
  expect(jump.height).toBeGreaterThanOrEqual(40);

  await expect(rail(page)).toBeHidden();
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(rail(page)).toBeVisible();
  await rail(page).getByRole("group", { name: "Matched in" }).getByRole("button", { name: "Transcript" }).click();
  await expect(page).toHaveURL(/where=transcript$/);

  await pageField(page).fill("sourdough");
  await pageField(page).press("Enter");
  await expect(page).toHaveURL(/\/search\?q=sourdough&where=transcript$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
