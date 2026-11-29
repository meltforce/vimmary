import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.ts";

// The preview fixtures: internal/storage/fixtures/preview.json.
const videoTitles = [
  "Fixture: Postgres indexes in fifteen minutes",
  "Fixture: Context cancellation in Go",
  "Fixture: Sourdough starter from scratch",
  "Fixture: Vortrag über Wärmepumpen",
];

test("the library lists the fixture videos and no podcast episodes", async ({ page }) => {
  await page.goto("/");
  for (const title of videoTitles) {
    await expect(page.getByRole("heading", { name: title, level: 3 })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: /Fixture Weekly/ })).toHaveCount(0);
});

test("opening a video shows its summary", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Context cancellation in Go/ }).click();
  await expect(page).toHaveURL(/\/video\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name: "Fixture: Context cancellation in Go", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Overview", level: 2 })).toBeVisible();
});

test("search narrows the library to the matching video", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("searchbox", { name: "Search" }).fill("sourdough");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?q=sourdough$/);
  await expect(
    page.getByRole("heading", { name: "Fixture: Sourdough starter from scratch" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: videoTitles[0] })).toHaveCount(0);
});

for (const [path, heading] of [
  ["/inbox", "Inbox"],
  ["/channels", "Channels & shows"],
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
  const loaded = await page.evaluate(() =>
    ["Inter Variable", "Libre Franklin Variable", "Source Serif 4 Variable"].map((name) =>
      document.fonts.check(`16px "${name}"`),
    ),
  );
  expect(loaded).toEqual([true, true, true]);

  expect(fontURLs.length).toBeGreaterThan(0);
  for (const url of fontURLs) expect(url.startsWith(baseURL!)).toBe(true);
  expect(fontURLs.join(" ")).not.toMatch(/bricolage|public-sans/);
});

test("the header carries the nav, and Add opens the URL field", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Today", "Inbox", "Channels"]) {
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

// What /api/v1/config/features answers decides the menu; the instance under
// test has no auth block, so the answer of one that has is put in its place.
async function withFeatures(page: Page, patch: Record<string, unknown>) {
  await page.route("**/api/v1/config/features", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), ...patch } });
  });
}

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
