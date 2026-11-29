import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures.ts";

// The preview fixtures give the inbox two new videos of one channel and no
// row that is failed, running or without captions. Those states are served
// to the page in place of the instance's answer.

const now = Date.now();
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

function row(n: number, fields: Record<string, unknown>) {
  return {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    user_id: 1,
    youtube_id: `mockvid000${n}`,
    source: "youtube",
    external_id: `mockvid000${n}`,
    title: "",
    channel: "",
    detail_level: "medium",
    metadata: {},
    status: "failed",
    created_at: ago(600 + n),
    updated_at: ago(60 * n),
    ...fields,
  };
}

const failedVideo = row(1, {
  title: "Mock: a summary that was cut off",
  channel: "Mock Channel",
  error_message: "summarize: claude response truncated at max_tokens (JSON incomplete)",
});
const failedEpisode = row(2, {
  source: "podcast",
  youtube_id: "",
  external_id: "4411",
  title: "Mock Show 111: no transcript yet",
  channel: "Mock Show",
  error_message: "cast2md: episode 4411 has no transcript yet",
});
const running = row(3, { status: "processing", title: "Mock: being summarized", channel: "Mock Channel" });
const queued = row(4, { status: "pending", youtube_id: "x7Gq2LmP0aE" });
const noCaptions = row(5, { status: "no_captions", title: "Mock: nobody captioned this", channel: "Mock Channel" });

const byStatus: Record<string, unknown[]> = {
  failed: [failedVideo, failedEpisode],
  processing: [running],
  pending: [queued],
  no_captions: [noCaptions],
};

interface Seen {
  listSources: (string | null)[];
  posts: string[];
}

/** Serves the rows above for the status lists and the stats, and records what
 * the page asked for and which actions it posted. */
async function mockPipeline(page: Page): Promise<Seen> {
  const seen: Seen = { listSources: [], posts: [] };
  await page.route("**/api/v1/videos?*", async (route: Route) => {
    const url = new URL(route.request().url());
    const list = byStatus[url.searchParams.get("status") ?? ""];
    if (!list) return route.continue();
    seen.listSources.push(url.searchParams.get("source"));
    await route.fulfill({ json: { total: list.length, count: list.length, videos: list } });
  });
  await page.route("**/api/v1/stats?*", async (route: Route) => {
    const source = new URL(route.request().url()).searchParams.get("source");
    const response = await route.fetch();
    const failed = source === "youtube" ? 1 : 2;
    await route.fulfill({
      response,
      json: { ...(await response.json()), by_status: { completed: 6, failed, processing: 1, pending: 1, no_captions: 1 } },
    });
  });
  await page.route("**/api/v1/videos/**", async (route: Route) => {
    if (route.request().method() !== "POST") return route.continue();
    seen.posts.push(new URL(route.request().url()).pathname);
    await route.fulfill({ json: { status: "queued", retried: 1, transcribing: 1 } });
  });
  return seen;
}

const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const tab = (page: Page, name: string | RegExp) =>
  page.getByRole("group", { name: "Inbox sections" }).getByRole("button", { name });

test("New lists the fixture's inbox videos with Summarize, Watch and Dismiss", async ({ page }) => {
  await page.goto("/inbox");
  await expect(tab(page, /^New/)).toHaveAttribute("aria-pressed", "true");
  const list = section(page, "New");
  for (const title of ["Fixture: Reading a query plan", "Fixture: Testing with a real database"]) {
    const item = list.getByRole("listitem").filter({ hasText: title });
    await expect(item.getByRole("heading", { name: title, level: 3 })).toBeVisible();
    await expect(item.getByRole("button", { name: "Summarize" })).toBeVisible();
    await expect(item.getByRole("button", { name: `Watch: ${title}` })).toBeVisible();
    await expect(item.getByRole("button", { name: `Dismiss: ${title}` })).toBeVisible();
  }
  await expect(list.getByText("2 videos from followed channels, newest first.")).toBeVisible();
});

test("Summarize, Watch and Dismiss post to the item's endpoints", async ({ page }) => {
  const posts: string[] = [];
  await page.route("**/api/v1/inbox/*/*", async (route) => {
    posts.push(new URL(route.request().url()).pathname.replace(/\/\d+\//, "/N/"));
    await route.fulfill({ json: { ...failedVideo, status: "pending" } });
  });
  await page.goto("/inbox");
  const item = section(page, "New").getByRole("listitem").filter({ hasText: "Fixture: Reading a query plan" });

  await item.getByRole("button", { name: "Summarize" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Queued: Fixture: Reading a query plan" })).toBeVisible();
  await expect(page.getByRole("status").getByRole("link", { name: "Open Summarizing" })).toHaveAttribute(
    "href",
    "/inbox?view=summarizing",
  );

  await item.getByRole("button", { name: /^Dismiss:/ }).click();
  await expect.poll(() => posts).toEqual(["/api/v1/inbox/N/summarize", "/api/v1/inbox/N/dismiss"]);

  await item.getByRole("button", { name: /^Watch:/ }).click();
  await expect(page).toHaveURL(new RegExp(`/video/${failedVideo.id}$`));
  expect(posts[2]).toBe("/api/v1/inbox/N/summarize");
});

test("Dismiss all asks first, with an ink confirm, and Escape cancels", async ({ page }) => {
  let dismissed = false;
  await page.route("**/api/v1/inbox/dismiss-all", async (route) => {
    dismissed = true;
    await route.fulfill({ json: { dismissed: 2 } });
  });
  await page.goto("/inbox");
  const open = section(page, "New").getByRole("button", { name: "Dismiss all 2" });
  await open.click();

  const dialog = page.getByRole("dialog", { name: "Dismiss everything?" });
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(dialog).toHaveAccessibleDescription(/2 videos leave the inbox/);
  // Focus goes to Cancel, not to the confirming button.
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(dismissed).toBe(false);

  await open.click();
  await dialog.getByRole("button", { name: "Dismiss all" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Dismissed 2 videos." })).toBeVisible();
  expect(dismissed).toBe(true);
});

test("the channel filter of New lives in the URL", async ({ page }) => {
  await page.route("**/api/v1/channels", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const first = body.channels[0];
    await route.fulfill({
      response,
      json: {
        count: 2,
        channels: [
          { ...first, new_count: 2 },
          { ...first, id: first.id + 1000, channel_id: "UCother", title: "Mock Other Channel", new_count: 3 },
        ],
      },
    });
  });
  const asked: (string | null)[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/inbox" && url.searchParams.get("limit") !== "1") {
      asked.push(url.searchParams.get("subscription_id"));
    }
  });
  await page.goto("/inbox");
  const filter = page.getByRole("complementary", { name: "Inbox details" });
  await expect(filter.getByRole("button", { name: /All channels/ })).toHaveAttribute("aria-pressed", "true");
  await filter.getByRole("button", { name: /Mock Other Channel/ }).click();
  await expect(page).toHaveURL(/\/inbox\?channel=\d+$/);
  await expect(filter.getByRole("button", { name: /Mock Other Channel/ })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => asked.at(-1)).toMatch(/^\d+$/);
  expect(asked[0]).toBeNull();
});

test("the view is in the URL, and each tab carries its count", async ({ page }) => {
  await mockPipeline(page);
  await page.goto("/inbox?view=failed");
  await expect(tab(page, /^Failed/)).toHaveAttribute("aria-pressed", "true");
  await expect(tab(page, /^Failed/)).toHaveText(/Failed\s*2/);
  await expect(tab(page, /^Summarizing/)).toHaveText(/Summarizing\s*2/);
  await expect(tab(page, /^No captions/)).toHaveText(/No captions\s*1/);
  await expect(tab(page, /^New/)).toHaveText(/New\s*2/);

  await tab(page, /^No captions/).click();
  await expect(page).toHaveURL(/\/inbox\?view=captions$/);
  await expect(section(page, "No captions")).toBeVisible();
  await tab(page, /^New/).click();
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(section(page, "New")).toBeVisible();
});

test("Failed shows videos and episodes with their error verbatim, and retries them", async ({ page }) => {
  const seen = await mockPipeline(page);
  await page.goto("/inbox?view=failed");
  const list = section(page, "Failed");
  // Both sources are asked for: the list endpoint alone would drop the episode.
  await expect.poll(() => seen.listSources).toContain("all");
  expect(seen.listSources.every((s) => s === "all")).toBe(true);

  const video = list.getByRole("listitem").filter({ hasText: failedVideo.title as string });
  const episode = list.getByRole("listitem").filter({ hasText: failedEpisode.title as string });
  await expect(video.getByText(failedVideo.error_message as string, { exact: true })).toBeVisible();
  await expect(episode.getByText(failedEpisode.error_message as string, { exact: true })).toBeVisible();
  await expect(video.getByRole("link", { name: failedVideo.title as string })).toHaveAttribute(
    "href",
    `/video/${failedVideo.id}`,
  );
  await expect(episode.getByRole("link", { name: failedEpisode.title as string })).toHaveAttribute(
    "href",
    `/podcast/${failedEpisode.id}`,
  );
  // Voxtral reads a video's audio; an episode has only Retry.
  await expect(video.getByRole("button", { name: /^Transcribe with Voxtral:/ })).toBeVisible();
  await expect(episode.getByRole("button", { name: /^Transcribe with Voxtral:/ })).toHaveCount(0);

  // Retry all restarts videos only, and says how many.
  await expect(list.getByText("podcast episodes retry one at a time")).toBeVisible();
  await list.getByRole("button", { name: "Retry all 1 video" }).click();
  await episode.getByRole("button", { name: /^Retry:/ }).click();
  await video.getByRole("button", { name: /^Transcribe with Voxtral:/ }).click();
  await expect
    .poll(() => seen.posts)
    .toEqual([
      "/api/v1/videos/retry-all",
      `/api/v1/videos/${failedEpisode.id}/retry`,
      `/api/v1/videos/${failedVideo.id}/transcribe`,
    ]);
});

test("Summarizing lists running and queued rows, a queued one by its ID", async ({ page }) => {
  await mockPipeline(page);
  await page.goto("/inbox?view=summarizing");
  const list = section(page, "Summarizing");
  await expect(list.getByText("2 in progress. A finished summary moves to Today.")).toBeVisible();
  const items = list.getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Summarizing");
  await expect(items.nth(0).getByRole("heading", { name: running.title as string })).toBeVisible();
  await expect(items.nth(1)).toContainText("Queued");
  await expect(items.nth(1).getByRole("heading", { name: "x7Gq2LmP0aE" })).toBeVisible();
  await expect(items.nth(1)).toContainText("The title follows once the video's metadata is in.");
});

test("No captions offers Voxtral for one and for all", async ({ page }) => {
  const seen = await mockPipeline(page);
  await page.goto("/inbox?view=captions");
  const list = section(page, "No captions");
  const item = list.getByRole("listitem").filter({ hasText: noCaptions.title as string });
  await item.getByRole("button", { name: /^Transcribe with Voxtral:/ }).click();
  await item.getByRole("button", { name: /^Retry:/ }).click();
  await list.getByRole("button", { name: "Transcribe all 1", exact: true }).click();
  await expect
    .poll(() => seen.posts)
    .toEqual([
      `/api/v1/videos/${noCaptions.id}/transcribe`,
      `/api/v1/videos/${noCaptions.id}/retry`,
      "/api/v1/videos/transcribe-all",
    ]);
});

test("an empty inbox says so and points back to Today and to Channels", async ({ page }) => {
  await page.route("**/api/v1/inbox?*", (route) => route.fulfill({ json: { total: 0, count: 0, items: [] } }));
  await page.goto("/inbox");
  const list = section(page, "New");
  await expect(list.getByRole("heading", { name: "No new videos from your channels.", level: 3 })).toBeVisible();
  await expect(list.getByText("Nothing to triage")).toBeVisible();
  await expect(list.getByRole("link", { name: "Back to Today" })).toHaveAttribute("href", "/");
  await expect(list.getByRole("link", { name: "Follow more channels" })).toHaveAttribute("href", "/channels");
  await expect(list.getByRole("button", { name: /Dismiss all/ })).toHaveCount(0);
});

test("on a phone the Inbox has the title alone, a scrolling switch and channel chips", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockPipeline(page);
  await page.goto("/inbox?view=captions");
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await expect(page.getByText("Triage · queue · failures")).toBeHidden();
  await expect(page.getByRole("complementary", { name: "Inbox details" })).toBeHidden();
  // The selected view is scrolled into the switch.
  await expect(tab(page, /^No captions/)).toBeInViewport();
  await expect(
    section(page, "No captions").getByRole("button", { name: "Transcribe all 1 with Voxtral" }),
  ).toBeVisible();
  const scrolls = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(scrolls).toBe(true);
});

// ── Add popover, paste, toasts ─────────────────────────────────────────────

async function paste(page: Page, text: string, selector = "body") {
  await page.evaluate(
    ([t, sel]) => {
      const data = new DataTransfer();
      data.setData("text", t);
      document
        .querySelector(sel)!
        .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    },
    [text, selector],
  );
}

test("a URL pasted on the page opens Add with the field filled in; Escape closes it", async ({ page }) => {
  await page.goto("/stats");
  await paste(page, "https://youtu.be/x7Gq2LmP0aE");
  const dialog = page.getByRole("dialog", { name: "Add" });
  await expect(dialog.getByLabel("YouTube URL")).toHaveValue("https://youtu.be/x7Gq2LmP0aE");
  await expect(dialog.getByLabel("YouTube URL")).toBeFocused();
  await expect(dialog.getByRole("link", { name: "Inbox" })).toHaveAttribute("href", "/inbox?view=summarizing");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Text that is not one URL, and a paste into a field, open nothing.
  await paste(page, "see https://youtu.be/x7Gq2LmP0aE");
  await paste(page, "https://youtu.be/x7Gq2LmP0aE", 'input[type="search"]');
  await expect(dialog).toHaveCount(0);

  // A press outside closes it as well.
  await paste(page, "https://youtu.be/x7Gq2LmP0aE");
  await expect(dialog).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(dialog).toHaveCount(0);
});

test("Enter submits the pasted URL; the confirmation links to the Inbox and closes by itself", async ({ page }) => {
  let submitted: unknown;
  await page.route("**/api/v1/videos", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    submitted = route.request().postDataJSON();
    await route.fulfill({ json: { status: "queued", youtube_id: "x7Gq2LmP0aE" } });
  });
  await page.clock.install();
  await page.goto("/stats");
  await paste(page, "https://youtu.be/x7Gq2LmP0aE");
  await page.keyboard.press("Enter");

  const toast = page.getByRole("status").filter({ hasText: "Queued. It shows up in the Inbox." });
  await expect(toast).toBeVisible();
  expect(submitted).toEqual({ url: "https://youtu.be/x7Gq2LmP0aE" });
  await expect(page.getByRole("dialog", { name: "Add" })).toHaveCount(0);
  await expect(toast.getByRole("link", { name: "Open Inbox" })).toHaveAttribute("href", "/inbox?view=summarizing");
  // Bottom left, 24px from the edges.
  const box = (await toast.boundingBox())!;
  expect(Math.round(box.x)).toBe(24);
  expect(Math.round(box.y + box.height)).toBe(page.viewportSize()!.height - 24);

  await page.clock.fastForward(6_500);
  await expect(toast).toHaveCount(0);
});

test("a refused URL is an error toast that stays until dismissed, and the field keeps the link", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await page.getByRole("button", { name: "Add" }).click();
  const dialog = page.getByRole("dialog", { name: "Add" });
  await dialog.getByLabel("YouTube URL").fill("https://example.com/not-a-video");
  await page.keyboard.press("Enter");

  const toast = page.getByRole("alert").filter({ hasText: "Not added" });
  await expect(toast).toBeVisible();
  // The server's own message, not a paraphrase.
  await expect(toast).toContainText(/youtube/i);
  await expect(dialog.getByLabel("YouTube URL")).toHaveValue("https://example.com/not-a-video");
  await expect(dialog.getByLabel("YouTube URL")).toHaveAttribute("aria-invalid", "true");

  await page.clock.fastForward(30_000);
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toHaveCount(0);
});

test("on a phone a toast sits above the tab bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/videos", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({ json: { status: "queued", youtube_id: "x7Gq2LmP0aE" } });
  });
  await page.goto("/inbox");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("dialog", { name: "Add" }).getByLabel("YouTube URL").fill("https://youtu.be/x7Gq2LmP0aE");
  await page.keyboard.press("Enter");
  const toast = page.getByRole("status").filter({ hasText: "Queued." });
  await expect(toast).toBeVisible();
  const toastBox = (await toast.boundingBox())!;
  const barBox = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
  expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(barBox.y);
});

// ── Delete confirmation ────────────────────────────────────────────────────

test("deleting a video asks in a dialog with what is deleted, a danger confirm and Cancel focused", async ({ page }) => {
  let deleted = false;
  await page.route("**/api/v1/videos/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    deleted = true;
    await route.fulfill({ status: 204 });
  });
  await page.goto("/");
  await page.getByRole("link", { name: /Sourdough starter from scratch/ }).click();
  const more = page.getByRole("button", { name: "More: resummarize, delete" });
  const open = async () => {
    await more.click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
  };
  await open();

  const dialog = page.getByRole("dialog", { name: "Delete this video?" });
  await expect(dialog).toHaveAccessibleDescription(/The summary, the transcript and the embedding are removed/);
  await expect(dialog.getByText("Fixture Kitchen · Fixture: Sourdough starter from scratch")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  // Tab stays inside the dialog.
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Delete" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(deleted).toBe(false);

  await open();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => deleted).toBe(true);
});
