import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.ts";

// The fixture with a timed transcript (18 lines) and six chapters with start
// times: 0:00, 1:35, 4:00, 6:42, 8:18, 9:50.
const TIMED = "Fixture: Postgres indexes in fifteen minutes";
const UNTIMED = "Fixture: Context cancellation in Go";

async function idOf(page: Page, title: string): Promise<string> {
  const list = await (await page.request.get("/api/v1/videos")).json();
  return list.videos.find((v: { title: string }) => v.title === title).id;
}

// A stand-in for YouTube's IFrame API: the instance under test has no route
// to YouTube and the fixture IDs are not videos. The page talks to it exactly
// as to the real one; the test moves its clock and reads what was sought.
async function stubYouTube(page: Page, opts: { fail?: boolean } = {}) {
  await page.route(/youtube\.com\/iframe_api/, (route) => route.abort());
  await page.addInitScript((fail) => {
    type Events = {
      onReady?: (e: unknown) => void;
      onStateChange?: (e: unknown) => void;
      onError?: (e: unknown) => void;
    };
    const state = { time: 0, seeks: [] as number[], events: {} as Events, player: null as unknown };
    class Player {
      constructor(el: HTMLElement, options: { events?: Events }) {
        el.setAttribute("data-testid", "yt-stub");
        state.events = options.events ?? {};
        state.player = this;
        setTimeout(() => (fail ? state.events.onError?.({ target: this, data: 150 }) : state.events.onReady?.({ target: this, data: 0 })), 0);
      }
      seekTo(seconds: number) {
        state.seeks.push(seconds);
        state.time = seconds;
      }
      getCurrentTime() {
        return state.time;
      }
      getPlayerState() {
        return 1;
      }
      destroy() {}
    }
    const w = window as unknown as Record<string, unknown>;
    w.YT = { Player, PlayerState: { PLAYING: 1 } };
    w.__yt = {
      seeks: () => state.seeks,
      // Plays from `seconds`: what YouTube reports when playback is there.
      playAt: (seconds: number) => {
        state.time = seconds;
        state.events.onStateChange?.({ target: state.player, data: 1 });
      },
    };
  }, opts.fail ?? false);
}

const seeks = (page: Page) => page.evaluate(() => (window as unknown as { __yt: { seeks: () => number[] } }).__yt.seeks());
const playAt = (page: Page, seconds: number) =>
  page.evaluate((s) => (window as unknown as { __yt: { playAt: (n: number) => void } }).__yt.playAt(s), seconds);

test("the player entry opens video and transcript in the rail, and the article stays", async ({ page }) => {
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}`);
  await page.getByRole("link", { name: /Play the video here/ }).click();

  await expect(page).toHaveURL(/\?watch=1$/);
  const rail = page.getByRole("complementary", { name: "Player and transcript" });
  await expect(rail.getByRole("heading", { name: "Playing" })).toBeVisible();
  await expect(rail.getByTestId("yt-stub")).toBeAttached();
  await expect(rail.getByText("01 / 06")).toBeVisible();
  await expect(rail.getByText("18 lines · 233 words")).toBeVisible();
  await expect(rail.getByText("Follows playback. Scrolling pauses that for 3 s. A line plays from its time.")).toBeVisible();
  // The summary is still there, beside it.
  await expect(page.getByRole("article").getByRole("heading", { name: "In short" })).toBeVisible();
  await expect(page.getByRole("article").getByRole("heading", { name: "Chapter by chapter" })).toBeVisible();
  // Topics stay in the rail; the chapter list gives way to the chapter bar.
  await expect(rail.getByRole("link", { name: "postgres" })).toBeVisible();
  await expect(rail.getByRole("navigation", { name: "Chapters" })).toHaveCount(0);
});

test("a timestamp in the article seeks the player, and the chapter that plays is marked", async ({ page }) => {
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}`);
  await page.getByRole("article").getByRole("link", { name: "Jump to 4:00" }).first().click();
  await expect(page).toHaveURL(/watch=1&t=240$/);
  await expect.poll(() => seeks(page)).toContain(240);

  await playAt(page, 250);
  const rail = page.getByRole("complementary", { name: "Player and transcript" });
  await expect(rail.getByText("03 / 06")).toBeVisible();
  await expect(rail.locator(".rp-chapter-now")).toContainText("GIN");
  await expect(rail.getByRole("link", { name: "YouTube at 4:10" })).toHaveAttribute("href", /fxTalk00001&t=250$/);
  await expect(rail.getByRole("button", { name: /Chapter 3, GIN, 4:00/ })).toHaveAttribute("aria-current", "true");
  await expect(rail.locator('.rp-line[aria-current="true"]')).toContainText("such as the keys of a JSONB document");
  // In the article the chapter that plays carries the mark, and only that one.
  const playing = page.getByRole("article").locator(".chapter", { hasText: "Playing" });
  await expect(playing).toHaveCount(1);
  await expect(playing.getByRole("heading", { level: 3 })).toHaveText("GIN");

  // A second timestamp while it is open replaces the URL instead of adding to history.
  await page.getByRole("article").getByRole("link", { name: "Jump to 6:42" }).first().click();
  await expect(page).toHaveURL(/watch=1&t=402$/);
  await expect.poll(() => seeks(page)).toContain(402);
});

test("a link that carries ?t= starts the player there", async ({ page }) => {
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}?watch=1&t=498`);
  await expect.poll(() => seeks(page)).toContain(498);
});

test("a transcript line plays from its time", async ({ page }) => {
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}?watch=1`);
  await page.getByRole("button", { name: /BRIN stores one summary per block range/ }).click();
  await expect.poll(() => seeks(page)).toContain(402);
});

test("the chapter bar steps and jumps through the chapters", async ({ page }) => {
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}?watch=1`);
  const rail = page.getByRole("complementary", { name: "Player and transcript" });
  await expect(rail.getByRole("button", { name: "Previous chapter" })).toBeDisabled();

  await rail.getByRole("button", { name: "Next chapter" }).click();
  await expect.poll(() => seeks(page)).toContain(95);
  await playAt(page, 95);
  await expect(rail.getByText("02 / 06")).toBeVisible();

  await rail.getByRole("button", { name: /Chapter 5, Partial indexes, 8:18/ }).click();
  await expect.poll(() => seeks(page)).toContain(498);
  await playAt(page, 498);
  await rail.getByRole("button", { name: "Previous chapter" }).click();
  await expect.poll(() => seeks(page)).toContain(402);
});

test("transcript search counts its hits, marks them and steps through them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}?watch=1`);
  const rail = page.getByRole("complementary", { name: "Player and transcript" });
  const search = rail.getByRole("search", { name: "Search transcript" });
  await expect(search.getByRole("button", { name: "Next match" })).toBeDisabled();

  // "EXPLAIN" is in one line twice: one hit, two marks.
  await search.getByRole("searchbox", { name: "Search transcript" }).fill("explain");
  const hits = search.locator(".rp-hits");
  await expect(hits).toHaveText("1/1");
  await expect(rail.locator(".rp-text mark")).toHaveCount(2);

  // "table" is in three lines.
  await search.getByRole("searchbox").fill("TABLE");
  await expect(hits).toHaveText("1/3");
  await expect(rail.locator(".rp-text mark")).toHaveCount(3);
  await expect(rail.locator(".rp-text mark.is-current").first()).toBeInViewport();

  await search.getByRole("button", { name: "Next match" }).click();
  await expect(hits).toHaveText("2/3");
  await expect(rail.locator(".rp-text mark.is-current")).toBeInViewport();
  await search.getByRole("button", { name: "Next match" }).click();
  await search.getByRole("button", { name: "Next match" }).click();
  await expect(hits).toHaveText("1/3");
  await search.getByRole("button", { name: "Previous match" }).click();
  await expect(hits).toHaveText("3/3");
  // Enter steps forward as well.
  await search.getByRole("searchbox").press("Enter");
  await expect(hits).toHaveText("1/3");

  await search.getByRole("searchbox").fill("kubernetes");
  await expect(hits).toHaveText("0/0");
});

test("the transcript follows playback, and a manual scroll holds it for three seconds", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}?watch=1`);
  const pane = page.locator(".rp-pane");
  await expect(pane.locator(".rp-line")).toHaveCount(18);
  // Scrolled into the article, where the rail is pinned under the header.
  await page.getByRole("heading", { name: "Chapter by chapter" }).scrollIntoViewIfNeeded();
  await expect(pane).toBeInViewport({ ratio: 1 });
  const last = pane.locator(".rp-line").last();
  await expect(last).not.toBeInViewport();
  const pageScroll = () => page.evaluate(() => window.scrollY);
  const before = await pageScroll();

  // Playback reaches the last line: the pane scrolls to it, the page does not.
  await playAt(page, 850);
  await expect(last).toHaveAttribute("aria-current", "true");
  await expect(last).toBeInViewport();
  expect(await pageScroll()).toBe(before);

  // The reader scrolls back up; playback moving on does not pull the pane away.
  await pane.hover();
  await page.mouse.wheel(0, -2000);
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBe(0);
  await playAt(page, 760);
  await playAt(page, 850);
  await page.waitForTimeout(400);
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(0);

  // After the three seconds it follows again.
  await page.waitForTimeout(3000);
  await playAt(page, 760);
  await playAt(page, 850);
  await expect(last).toBeInViewport();
});

test("closing the player brings the player entry and the chapter list back", async ({ page }) => {
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}?watch=1&t=95`);
  await page.getByRole("button", { name: "Close player" }).click();
  await expect(page).toHaveURL(new RegExp(`/video/${id}$`));
  const rail = page.getByRole("complementary", { name: "Video and navigation" });
  await expect(rail.getByRole("link", { name: /Play the video here/ })).toBeVisible();
  await expect(rail.getByRole("navigation", { name: "Chapters" })).toBeVisible();
  await expect(page.getByRole("article").getByText("Playing")).toHaveCount(0);
});

test("a video that cannot be embedded says so, and its lines open YouTube at their time", async ({ page }) => {
  await stubYouTube(page, { fail: true });
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}?watch=1`);
  const rail = page.getByRole("complementary", { name: "Player and transcript" });
  await expect(rail.getByText("This video cannot be embedded.")).toBeVisible();
  await expect(rail.getByRole("link", { name: "Watch on YouTube" })).toHaveAttribute("href", /watch\?v=fxTalk00001$/);
  await expect(rail.getByRole("link", { name: /BRIN stores one summary per block range/ })).toHaveAttribute(
    "href",
    /watch\?v=fxTalk00001&t=402$/,
  );
  await expect(rail.getByRole("button", { name: "Next chapter" })).toBeDisabled();
});

test("without a timed transcript the video plays and the transcript is plain text", async ({ page }) => {
  await stubYouTube(page);
  const id = await idOf(page, UNTIMED);
  await page.route(`**/api/v1/videos/${id}/segments`, (route) => route.fulfill({ json: { available: false, segments: [] } }));
  await page.goto(`/video/${id}`);
  await page.getByRole("link", { name: /Transcript/ }).click();
  const rail = page.getByRole("complementary", { name: "Player and transcript" });
  await expect(rail.getByTestId("yt-stub")).toBeAttached();
  await expect(rail.getByText("49 words")).toBeVisible();
  await expect(rail.locator(".rp-plain")).toContainText("A context carries a deadline");
  await expect(rail.getByRole("search")).toHaveCount(0);
});

test("a failed fetch of the timed transcript can be retried", async ({ page }) => {
  await stubYouTube(page);
  const id = await idOf(page, UNTIMED);
  let calls = 0;
  await page.route(`**/api/v1/videos/${id}/segments`, (route) => {
    calls++;
    return calls === 1
      ? route.fulfill({ status: 502, json: { error: "segments fetch failed" } })
      : route.fulfill({ json: { available: true, segments: [{ s: 0, d: 4, t: "A context carries a deadline." }] } });
  });
  await page.goto(`/video/${id}?watch=1`);
  const rail = page.getByRole("complementary", { name: "Player and transcript" });
  await expect(rail.getByText("The timed transcript could not be fetched.")).toBeVisible();
  await rail.getByRole("button", { name: "Try again" }).click();
  await expect(rail.getByText("1 lines · 49 words")).toBeVisible();
});

test("on a phone the player comes before the article and stays under the header", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubYouTube(page);
  const id = await idOf(page, TIMED);
  await page.goto(`/video/${id}?watch=1`);
  const frame = page.locator(".rp-frame");
  const inShort = page.getByRole("heading", { name: "In short" });
  // The frame holds the player once the timed transcript has arrived.
  await expect(frame.getByTestId("yt-stub")).toBeAttached();
  expect((await frame.boundingBox())!.y).toBeLessThan((await inShort.boundingBox())!.y);
  await inShort.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 1200);
  await expect(frame).toBeInViewport();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
