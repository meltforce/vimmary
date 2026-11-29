import { test, expect } from "./fixtures.ts";
import { channel, record, show, withChannels, withShows } from "./subscriptions.ts";

// The preview fixtures hold one followed channel, "Fixture Engineering"
// (paused, two inbox items, two videos in the library), and videos of two
// channels nobody follows.

test("Channels lists the followed channel with its library count and state", async ({ page }) => {
  await page.goto("/channels");
  await expect(page.getByRole("heading", { name: "Channels", level: 1 })).toBeVisible();
  await expect(page.getByText("1 followed")).toBeVisible();
  await expect(page.getByText("1 paused")).toBeVisible();
  await expect(page.getByRole("link", { name: "2 new in the inbox" })).toHaveAttribute("href", "/inbox");

  const row = page.getByRole("listitem").filter({ hasText: "Fixture Engineering" });
  await expect(row.getByRole("link", { name: /Fixture Engineering/ })).toHaveAttribute(
    "href",
    "/library?channel=Fixture%20Engineering",
  );
  await expect(row).toContainText("2 in library · not polled while paused");
  await expect(row.getByText("Paused", { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "Resume Fixture Engineering" })).toBeVisible();
  // Without cast2md there is no shows section.
  await expect(page.getByRole("heading", { name: /Podcast shows/ })).toHaveCount(0);
});

test("a row says what the last poll found: new items, nothing, a missed feed, a missing channel, another failure", async ({
  page,
}) => {
  await withChannels(page, [
    channel(1, "Has New", { new_count: 2, library_count: 19 }),
    channel(2, "Quiet", { library_count: 12 }),
    channel(3, "Missed Once", {
      last_error: "channel feed returned status 404",
      feed_misses: 1,
      last_success_at: new Date(Date.now() - 38 * 60_000).toISOString(),
    }),
    channel(4, "Gone", {
      last_error: "channel feed returned status 404",
      feed_misses: 12,
      feed_not_found: true,
      last_success_at: "2026-11-24T09:02:00Z",
    }),
    channel(5, "Unreachable", { last_error: "fetch channel feed: connection reset by peer" }),
  ]);
  await page.goto("/channels");
  const row = (name: string) => page.getByRole("listitem").filter({ hasText: name });

  await expect(row("Has New").getByRole("link", { name: "2 new in the inbox" })).toHaveAttribute("href", "/inbox");
  await expect(row("Has New")).toContainText(/19 in library · polled \d\d:\d\d/);
  await expect(row("Quiet")).toContainText("nothing new");

  // One cycle of 404s is the endpoint's ordinary behaviour, not an alarm.
  await expect(row("Missed Once")).toContainText(/Feed answered 404 at \d\d:\d\d on all three attempts/);
  await expect(row("Missed Once")).toContainText(/next poll \d\d:\d\d/);
  await expect(row("Missed Once")).toContainText(/last success/);
  await expect(row("Missed Once")).not.toContainText("Feed not found");

  await expect(row("Gone")).toContainText("Feed not found on 12 polls in a row since Nov 24.");
  await expect(row("Gone").getByRole("link", { name: "Check on YouTube" })).toHaveAttribute(
    "href",
    "https://www.youtube.com/channel/UCmock000000000000000004",
  );
  // The head counts only the feeds past the threshold, and links to the row.
  const alert = page.getByRole("link", { name: "1 feed not found" });
  await expect(alert).toHaveAttribute("href", "#channel-4");

  await expect(row("Unreachable")).toContainText("Last poll failed: fetch channel feed: connection reset by peer");
});

test("following by handle posts it and clears the field", async ({ page }) => {
  const calls = await record(page, "**/api/v1/channels", channel(9, "New Channel"));
  await page.goto("/channels");
  const field = page.getByLabel("Follow a YouTube channel");
  const follow = page.getByRole("button", { name: "Follow", exact: true });
  await expect(follow).toBeDisabled();
  await field.fill("@newchannel");
  await follow.click();
  await expect(field).toHaveValue("");
  expect(calls).toEqual([{ method: "POST", path: "/api/v1/channels", body: { url: "@newchannel" } }]);
});

test("a follow the server refuses shows its message", async ({ page }) => {
  await page.goto("/channels");
  await page.getByLabel("Follow a YouTube channel").fill("https://example.com/not-youtube");
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("resolve channel");
});

test("the Takeout import posts the pasted CSV and reports what it did", async ({ page }) => {
  const calls = await record(page, "**/api/v1/channels/import", { imported: 41, skipped: 3 });
  await page.goto("/channels");
  await page.getByRole("button", { name: "Import from Google Takeout" }).click();
  const csv = "Channel Id,Channel Url,Channel Title\nUCabc,https://www.youtube.com/channel/UCabc,Some Channel";
  await page.getByLabel("Paste subscriptions.csv").fill(csv);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("41 followed · 3 skipped.");
  expect(calls).toEqual([{ method: "POST", path: "/api/v1/channels/import", body: { csv } }]);
  await page.getByRole("button", { name: "Hide Takeout import" }).click();
  await expect(page.getByLabel("Paste subscriptions.csv")).toHaveCount(0);
});

test("Pause and Resume send the new state for that channel", async ({ page }) => {
  await withChannels(page, [channel(1, "Running"), channel(2, "Stopped", { enabled: false })]);
  const calls = await record(page, "**/api/v1/channels/*", { status: "ok" });
  await page.goto("/channels");
  await page.getByRole("button", { name: "Pause Running" }).click();
  await page.getByRole("button", { name: "Resume Stopped" }).click();
  await expect.poll(() => calls.length).toBe(2);
  expect(calls).toEqual([
    { method: "PUT", path: "/api/v1/channels/1", body: { enabled: false } },
    { method: "PUT", path: "/api/v1/channels/2", body: { enabled: true } },
  ]);
});

test("Unfollow asks under the row, and only the confirmation deletes", async ({ page }) => {
  await withChannels(page, [channel(3, "Tailscale", { library_count: 12 })]);
  const calls = await record(page, "**/api/v1/channels/*", { status: "deleted" });
  await page.goto("/channels");

  const unfollow = page.getByRole("button", { name: "Unfollow Tailscale" });
  await unfollow.click();
  const confirm = page.getByRole("alertdialog", { name: "Unfollow Tailscale?" });
  await expect(confirm).toContainText("The 12 summaries stay in the library");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  expect(calls).toEqual([]);

  await unfollow.click();
  await confirm.getByRole("button", { name: "Unfollow" }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toMatchObject({ method: "DELETE", path: "/api/v1/channels/3" });
});

test("more than ten followed channels fold behind Show all", async ({ page }) => {
  await withChannels(
    page,
    Array.from({ length: 12 }, (_, i) => channel(i + 1, `Channel ${String(i + 1).padStart(2, "0")}`, { library_count: 20 - i })),
  );
  await page.goto("/channels");
  const rows = page.getByRole("list").first().getByRole("listitem");
  await expect(rows).toHaveCount(10);
  await expect(page.getByText("Channel 12")).toHaveCount(0);
  await page.getByRole("button", { name: "Show all 12 channels" }).click();
  await expect(rows).toHaveCount(12);
  await page.getByRole("button", { name: "Show fewer" }).click();
  await expect(rows).toHaveCount(10);
});

test("channels known from single videos are folded, link into the library and can be followed by name", async ({
  page,
}) => {
  const calls = await record(page, "**/api/v1/channels", channel(9, "Fixture Kitchen"));
  await page.goto("/channels");
  await expect(page.getByRole("heading", { name: "From single videos · 2 not followed" })).toBeVisible();
  await expect(page.getByText("Fixture Kitchen")).toHaveCount(0);

  await page.getByRole("button", { name: "Show 2 channels" }).click();
  const row = page.getByRole("listitem").filter({ hasText: "Fixture Kitchen" });
  await expect(row.getByRole("link", { name: /Fixture Kitchen/ })).toHaveAttribute("href", "/library?channel=Fixture%20Kitchen");
  await expect(row).toContainText("1 in library");
  await row.getByRole("button", { name: "Follow Fixture Kitchen" }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toEqual({ method: "POST", path: "/api/v1/channels", body: { channel: "Fixture Kitchen" } });

  await page.getByRole("button", { name: "Show fewer" }).click();
  await expect(page.getByText("Fixture Haustechnik")).toHaveCount(0);
});

test("with cast2md the subscribed shows are listed and lead to the shows view", async ({ page }) => {
  await withShows(page, [
    show(1, "Tiefenschärfe", { summarized_count: 41, episode_count: 112 }),
    show(2, "Not Subscribed", { subscribed: false }),
  ]);
  await page.goto("/channels");
  await expect(page.getByRole("heading", { name: "Podcast shows · 1" })).toBeVisible();
  await expect(page.getByText("1 show", { exact: true })).toBeVisible();
  const row = page.getByRole("listitem").filter({ hasText: "Tiefenschärfe" });
  await expect(row).toContainText(/41 of 112 episodes summarized · polled/);
  await expect(page.getByText("Not Subscribed")).toHaveCount(0);
  await expect(row.getByRole("link", { name: "Manage Tiefenschärfe" })).toHaveAttribute("href", "/podcasts/shows#show-1");
  await page.getByRole("link", { name: "Subscribe to a cast2md feed" }).click();
  await expect(page).toHaveURL(/\/podcasts\/shows$/);
  await expect(page.getByRole("heading", { name: "Podcasts", level: 1 })).toBeVisible();
});

test("Channels fits a phone without scrolling sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withChannels(page, [
    channel(1, "A Channel With A Rather Long Name For A Phone", { new_count: 2, library_count: 19 }),
    channel(4, "Gone", { last_error: "channel feed returned status 404", feed_misses: 12, feed_not_found: true }),
  ]);
  await page.goto("/channels");
  await expect(page.getByRole("button", { name: "Unfollow Gone" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
