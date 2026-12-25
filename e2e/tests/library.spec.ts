import type { Page } from "@playwright/test";
import { test, expect, withFeatures } from "./fixtures.ts";

// The preview fixtures: internal/storage/fixtures/preview.json.
const videoTitles = [
  "Fixture: Postgres indexes in fifteen minutes",
  "Fixture: Context cancellation in Go",
  "Fixture: Sourdough starter from scratch",
  "Fixture: Vortrag über Wärmepumpen",
];

const episodeTitles = ["Fixture Weekly 101: Backups that restore", "Fixture Weekly 100: A hundred episodes"];

const feed = (page: Page) => page.locator(".lib-feed");
const rail = (page: Page) => page.getByRole("complementary", { name: "Filters" });
const active = (page: Page) => page.getByRole("region", { name: "Active filters" });
const rowTitles = (page: Page) => feed(page).locator(".feed-row h3");

// Every list request the page makes, so a test can say what the API was asked.
function listRequests(page: Page): URL[] {
  const seen: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/videos") seen.push(url);
  });
  return seen;
}

/* ── The Library ─────────────────────────────────────────────────────────── */

test("the library lists the finished summaries of both sources under a month heading, with the count", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  const requests = listRequests(page);
  await page.goto("/library");
  for (const title of [...videoTitles, ...episodeTitles]) {
    await expect(feed(page).getByRole("heading", { name: title, level: 3 })).toBeVisible();
  }
  await expect(feed(page).getByRole("heading", { level: 2 }).first()).toHaveText(/^[A-Z][a-z]+ \d{4}$/);
  await expect(active(page)).toContainText("6 items · page 1 of 1");
  await expect(page.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  // The endpoint's default is videos only, so the page names the source, and
  // it asks for finished rows.
  const asked = requests.find((u) => u.searchParams.has("limit"))!;
  expect(asked.searchParams.get("source")).toBe("all");
  expect(asked.searchParams.get("status")).toBe("completed");
  expect(asked.searchParams.get("limit")).toBe("20");
});

test("without cast2md the library lists videos only and has no type filter", async ({ page }) => {
  await page.goto("/library");
  await expect(rowTitles(page)).toHaveCount(4);
  await expect(feed(page).getByRole("heading", { name: /Fixture Weekly/ })).toHaveCount(0);
  await expect(rail(page).getByRole("group", { name: "Type" })).toHaveCount(0);
  await expect(rail(page).getByRole("group", { name: "Read state" })).toBeVisible();
});

test("a library row says channel, type, date and a language other than English, and opens the reading view", async ({ page }) => {
  await page.goto("/library");
  const german = feed(page).getByRole("link", { name: /Vortrag über Wärmepumpen/ });
  await expect(german).toContainText("Fixture Haustechnik");
  await expect(german).toContainText(/Video · [A-Z][a-z]{2} \d{1,2} · German/);
  const english = feed(page).getByRole("link", { name: /Context cancellation in Go/ });
  await expect(english).not.toContainText("English");
  await english.click();
  await expect(page).toHaveURL(/\/video\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Fixture: Context cancellation in Go", level: 1 })).toBeVisible();
});

test("the type filter narrows the library to podcasts and lives in the URL", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/library");
  await rail(page).getByRole("group", { name: "Type" }).getByRole("button", { name: "Podcasts" }).click();
  await expect(page).toHaveURL(/\/library\?type=podcasts$/);
  await expect(rowTitles(page)).toHaveText(episodeTitles);
  await expect(active(page).getByRole("button", { name: "Remove type filter: Podcasts" })).toBeVisible();
  await expect(active(page)).toContainText("2 of 6 · page 1 of 1");
  // The URL alone restores the view.
  await page.goto("/library?type=videos");
  await expect(rowTitles(page)).toHaveCount(4);
  await expect(rail(page).getByRole("group", { name: "Type" }).getByRole("button", { name: "Videos" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("channel and topic filters combine, show as chips, and a chip removes only its own filter", async ({ page }) => {
  await page.goto("/library");
  await rail(page).getByRole("button", { name: /^Fixture Engineering/ }).click();
  await expect(page).toHaveURL(/\/library\?channel=Fixture\+Engineering$/);
  await expect(rowTitles(page)).toHaveCount(2);

  await rail(page).getByRole("button", { name: "All 10 topics" }).click();
  await rail(page).getByRole("button", { name: /^postgres/ }).click();
  await expect(page).toHaveURL(/\/library\?channel=Fixture\+Engineering&topic=postgres$/);
  await expect(rowTitles(page)).toHaveText([videoTitles[0]]);
  await expect(rail(page).getByRole("button", { name: /^postgres/ })).toHaveAttribute("aria-pressed", "true");

  await active(page).getByRole("button", { name: "Remove channel filter: Fixture Engineering" }).click();
  await expect(page).toHaveURL(/\/library\?topic=postgres$/);
  await expect(active(page).getByRole("button", { name: "Remove topic filter: postgres" })).toBeVisible();

  await active(page).getByRole("button", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(rowTitles(page)).toHaveCount(4);
  await expect(active(page)).toContainText("No filters.");
});

test("the read-state, added and language filters go to the API as read, added and language", async ({ page }) => {
  const requests = listRequests(page);
  await page.goto("/library");
  await rail(page).getByRole("group", { name: "Read state" }).getByRole("button", { name: "Unread" }).click();
  await expect(page).toHaveURL(/\/library\?read=unread$/);
  await rail(page).getByRole("group", { name: "Added" }).getByRole("button", { name: "Month" }).click();
  await expect(page).toHaveURL(/\/library\?read=unread&added=month$/);
  await expect.poll(() => requests.some((u) => u.searchParams.get("read") === "unread" && u.searchParams.get("added") === "month")).toBe(true);
  await expect(active(page).getByRole("button", { name: "Remove read state filter: Unread" })).toBeVisible();
  await expect(active(page).getByRole("button", { name: "Remove added filter: Last month" })).toBeVisible();

  // The language filter against the fixture data: one German summary.
  await page.goto("/library?lang=de");
  await expect(rowTitles(page)).toHaveText(["Fixture: Vortrag über Wärmepumpen"]);
  await expect(rail(page).getByRole("group", { name: "Summary language" }).getByRole("button", { name: "German" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(requests.some((u) => u.searchParams.get("language") === "de")).toBe(true);
});

test("rows of two months stand under two month headings", async ({ page }) => {
  await page.route(/\/api\/v1\/videos\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.videos.forEach((v: { created_at: string }, i: number) => {
      v.created_at = i < 2 ? "2026-11-20T12:00:00Z" : "2026-10-15T12:00:00Z";
    });
    await route.fulfill({ response, json: body });
  });
  await page.goto("/library");
  await expect(feed(page).getByRole("heading", { level: 2 })).toHaveText(["November 2026", "October 2026"]);
  await expect(feed(page).locator(".lib-month").nth(0).getByRole("heading", { level: 3 })).toHaveCount(2);
  await expect(feed(page).locator(".lib-month").nth(1).getByRole("heading", { level: 3 })).toHaveCount(2);
});

test("a library longer than twenty rows has a pager that asks for the next twenty and writes the page into the URL", async ({ page }) => {
  // The six fixture rows stand for every page of a library of forty-five.
  await page.route(/\/api\/v1\/videos\?/, async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.delete("offset");
    const response = await route.fetch({ url: url.toString() });
    await route.fulfill({ response, json: { ...(await response.json()), total: 45 } });
  });
  const requests = listRequests(page);
  await page.goto("/library");
  const pager = page.getByRole("navigation", { name: "Pages" });
  await expect(pager).toContainText("Page 1 of 3 · 20 per page");
  await expect(pager.getByRole("button", { name: "Previous" })).toBeDisabled();
  await pager.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/library\?page=2$/);
  await expect(pager).toContainText("Page 2 of 3");
  await expect.poll(() => requests.some((u) => u.searchParams.get("offset") === "20")).toBe(true);
  await page.goto("/library?page=3");
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: "Next" })).toBeDisabled();
});

test("the fixture library fits one page and shows no pager", async ({ page }) => {
  await page.goto("/library");
  await expect(rowTitles(page)).toHaveCount(4);
  await expect(page.getByRole("navigation", { name: "Pages" })).toHaveCount(0);
});

test("filters that match nothing say so, and Clear filters brings the list back", async ({ page }) => {
  await page.goto("/library?topic=no-such-topic");
  await expect(page.getByRole("heading", { name: "Nothing matches these filters.", level: 3 })).toBeVisible();
  await expect(rowTitles(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(rowTitles(page)).toHaveCount(4);
});

test("an empty library says so instead of offering to clear filters", async ({ page }) => {
  await page.route(/\/api\/v1\/videos\?/, (route) => route.fulfill({ json: { videos: [], total: 0 } }));
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "No summaries yet.", level: 3 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
});

test("the library head counts the library and the unread rows, and links failures to the Inbox", async ({ page }) => {
  await page.route("**/api/v1/stats*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, unread_count: 7, by_status: { ...body.by_status, completed: 544, failed: 3 } } });
  });
  await page.goto("/library");
  const status = page.locator(".phead-status");
  await expect(status).toContainText("544 in library");
  await expect(status).toContainText("7 unread");
  await expect(status.getByRole("link", { name: "3 failed, in the Inbox" })).toHaveAttribute("href", "/inbox?view=failed");
});

test("while the list loads the library shows a skeleton, and a failed load an error with Retry", async ({ page }) => {
  let fail = true;
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/api\/v1\/videos\?/, async (route) => {
    if (fail) {
      await held;
      await route.fulfill({ status: 500, json: { error: "database is away" } });
    } else {
      await route.continue();
    }
  });
  await page.goto("/library");
  await expect(page.getByLabel("Loading the library")).toHaveAttribute("aria-busy", "true");
  release();
  const alert = feed(page).getByRole("alert");
  await expect(alert).toBeVisible({ timeout: 20_000 });
  fail = false;
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(rowTitles(page)).toHaveCount(4);
});

test("the library foot links the Atom feeds and the Inbox", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/library");
  const foot = page.locator(".lib-foot");
  await expect(foot.getByRole("link", { name: "Videos" })).toHaveAttribute("href", /\/feed\/atom\/[0-9a-f]+$/);
  await expect(foot.getByRole("link", { name: "Podcasts" })).toHaveAttribute("href", /\/feed\/atom\/[0-9a-f]+\/podcasts$/);
  await expect(foot.getByRole("link", { name: "All" })).toHaveAttribute("href", /\/feed\/atom\/[0-9a-f]+\/all$/);
  await expect(foot.getByRole("link", { name: "Inbox" })).toHaveAttribute("href", "/inbox");
});

test("links from before the redesign land where their content went", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  await page.goto("/library?q=sourdough");
  await expect(page).toHaveURL(/\/search\?q=sourdough$/);
  await page.goto("/library?status=failed");
  await expect(page).toHaveURL(/\/inbox\?view=failed$/);
  await page.goto("/podcasts?channel=Fixture%20Weekly");
  await expect(page).toHaveURL(/\/library\?type=podcasts&channel=Fixture%20Weekly$/);
  await expect(rowTitles(page)).toHaveText(episodeTitles);
});

test("on a phone the library's filters open under a Filters button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/library");
  await expect(rowTitles(page)).toHaveCount(4);
  await expect(rail(page)).toBeHidden();
  const button = page.getByRole("button", { name: "Filters" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(rail(page)).toBeVisible();
  expect((await rail(page).boundingBox())!.y).toBeLessThan((await rowTitles(page).first().boundingBox())!.y);
  await rail(page).getByRole("button", { name: /^Fixture Kitchen/ }).click();
  await expect(rowTitles(page)).toHaveText(["Fixture: Sourdough starter from scratch"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("on a phone the count and the Filters button share one line, with filters and without", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const count = active(page).locator(".lib-count");
  const button = active(page).getByRole("button", { name: "Filters" });
  const sameLine = async () => {
    const c = (await count.boundingBox())!;
    const b = (await button.boundingBox())!;
    expect(c.height).toBeLessThan(24); // one line of 12 px mono
    expect(c.y).toBeGreaterThanOrEqual(b.y);
    expect(c.y + c.height).toBeLessThanOrEqual(b.y + b.height);
  };

  await page.goto("/library");
  await expect(count).toHaveText("4 items · page 1 of 1");
  await expect(active(page).getByText("No filters.")).toBeHidden();
  await sameLine();

  await page.goto("/library?topic=postgres&channel=Fixture%20Engineering");
  await expect(count).toHaveText("1 of 4 · page 1 of 1");
  await expect(active(page).getByRole("button", { name: "Clear all" })).toBeVisible();
  await sameLine();
});

/* ── The shell ───────────────────────────────────────────────────────────── */

test("the header's search field submits to the Search view from any page", async ({ page }) => {
  await page.goto("/stats");
  await page.getByRole("searchbox", { name: "Search", exact: true }).fill("sourdough");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=sourdough$/);
  await expect(page.getByRole("heading", { name: "“sourdough”", level: 1 })).toBeVisible();
  // On the Search view the field shows the query it ran.
  await expect(page.getByRole("searchbox", { name: "Search", exact: true })).toHaveValue("sourdough");
});

test("on a phone the header has a search icon that opens the Search view with its field focused", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("searchbox", { name: "Search", exact: true })).toBeHidden();
  await page.getByRole("link", { name: "Search summaries and transcripts" }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toBeFocused();
});

for (const [path, heading] of [
  ["/inbox", "Inbox"],
  ["/stats", "Stats"],
  ["/settings", "Settings"],
] as const) {
  test(`${path} renders`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  });
}

// A tailnet client has no route to a font CDN, so every font file has to come
// from the instance itself.
test("the three Direction 2 font families are served by the instance", async ({ page, baseURL }) => {
  const fontURLs: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "font") fontURLs.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const family = (selector: string) =>
    page.locator(selector).first().evaluate((el) => getComputedStyle(el).fontFamily);
  expect(await family("body")).toMatch(/^"?Inter Variable/);
  expect(await family("a.wordmark")).toMatch(/^"?Libre Franklin Variable/);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-read"))).toMatch(
    /Source Serif 4 Variable/,
  );
  // Letters, not check()'s default text, a space: Fontsource 6 lists the space in
  // latin-ext as well, a file the browser does not fetch for this page.
  const loaded = await page.evaluate(() =>
    ["Inter Variable", "Libre Franklin Variable", "Source Serif 4 Variable"].map((name) =>
      document.fonts.check(`16px "${name}"`, "Aa"),
    ),
  );
  expect(loaded).toEqual([true, true, true]);

  expect(fontURLs.length).toBeGreaterThan(0);
  for (const url of fontURLs) expect(url.startsWith(baseURL!)).toBe(true);
  expect(fontURLs.join(" ")).not.toMatch(/bricolage|public-sans/);
});

// The Shelf stylesheet went with its last page; its tokens must not come back
// through a stylesheet the app loads at start.
test("no stylesheet of the app defines or uses a Shelf token", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const css = await page.evaluate(() =>
    [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("\n"),
  );
  expect(css).toContain("--ground");
  expect(css).not.toMatch(/--color-neutral-|--color-card|--radius-pill|--shadow-card|--font-heading|--rule-strong/);
});

test("the header carries the nav, and Add opens the URL field", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Today", "Inbox", "Library", "Channels"]) {
    await expect(nav.getByRole("link", { name })).toBeVisible();
  }
  await expect(nav.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("dialog", { name: "Add" }).getByLabel("YouTube URL")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Add" })).toHaveCount(0);
});

test("Control+K focuses the header search from anywhere on the page", async ({ page }) => {
  await page.goto("/stats");
  const search = page.getByRole("searchbox", { name: "Search" });
  await expect(search).not.toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
});

// The fixture instance runs without an auth block: user 1 is the admin and
// is recognised without a session.
test("without application login the account menu has the admin's entries and no sign-out", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Account, stats and settings" }).click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu.getByRole("menuitem", { name: "Stats" })).toHaveAttribute("href", "/stats");
  await expect(menu.getByRole("menuitem", { name: "Settings" })).toHaveAttribute("href", "/settings");
  await expect(menu.getByRole("menuitem", { name: "LLM providers and keys" })).toHaveAttribute(
    "href",
    "/settings?tab=llm",
  );
  await expect(menu.getByRole("menuitem", { name: "Atom feed" })).toHaveAttribute("href", /\/feed\/atom\/.+/);
  // User management and sign-out exist only with application login.
  await expect(menu.getByRole("menuitem", { name: "Users" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Sign out" })).toHaveCount(0);
});

test("with a password session the account menu offers Users and Sign out", async ({ page }) => {
  await withFeatures(page, { auth_enabled: true, auth_method: "password", is_admin: true });
  let loggedOut = false;
  await page.route("**/auth/logout", async (route) => {
    loggedOut = true;
    await route.fulfill({ status: 204 });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Account, stats and settings" }).click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu.getByRole("menuitem", { name: "Users" })).toHaveAttribute("href", "/settings?tab=users");
  await menu.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login\?signed_out=1$/);
  expect(loggedOut).toBe(true);
});

test("a member recognised through Tailscale gets neither the admin entries nor Sign out", async ({ page }) => {
  await withFeatures(page, { auth_enabled: true, auth_method: "tailscale", is_admin: false });
  await page.goto("/");
  await page.getByRole("button", { name: "Account, stats and settings" }).click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu.getByRole("menuitem", { name: "Settings" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "LLM providers and keys" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Users" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Sign out" })).toHaveCount(0);
});

test("on a phone the nav is a tab bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toHaveCount(1);
  await expect(nav.getByRole("link", { name: /Inbox/ })).toBeVisible();
  const box = await nav.boundingBox();
  expect(box && box.y + box.height).toBeGreaterThan(800);
});
