import type { Page } from "@playwright/test";
import { test, expect, withFeatures } from "./fixtures.ts";

// The fixture instance runs without an auth block and without cast2md: user 1
// is the admin. The account, user and podcast sections of an instance that
// has both are reached by answering their API calls here.

const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" });
const section = (page: Page, name: string | RegExp) => page.getByRole("region", { name });

test("Settings is one page: the sections of this instance, and a nav that lists exactly those", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  for (const name of ["Identity", "Karakeep", "Feed", "Assistant", "Summaries", "LLM providers"]) {
    await expect(section(page, new RegExp(`^${name}`))).toBeVisible();
    await expect(nav(page).getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await expect(nav(page).getByRole("link")).toHaveCount(6);
  // No application login and no cast2md: those sections do not exist.
  for (const name of ["Account", "Sessions", "Access tokens", "Users", "Podcasts"]) {
    await expect(section(page, new RegExp(`^${name}`))).toHaveCount(0);
  }
  await expect(page.locator(".phead-status")).toContainText("Signed in as local");
  await expect(page.locator(".phead-status")).toContainText("Admin");
});

test("Identity shows the account, and Appearance switches the theme and keeps the choice", async ({ page }) => {
  await page.goto("/settings");
  const identity = section(page, "Identity");
  await expect(identity.locator(".srow", { hasText: "Account" })).toContainText("local");
  await expect(identity.locator(".srow", { hasText: "Role" })).toContainText("Admin");
  await expect(identity.locator(".srow", { hasText: "Podcasts" })).toContainText("cast2md is not configured");

  const appearance = identity.getByRole("group", { name: "Appearance" });
  await expect(appearance.getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true");
  await appearance.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  // The dark tokens take effect: the ground is no longer the light one.
  const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(ground).not.toBe("rgb(244, 243, 239)");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(
    section(page, "Identity").getByRole("group", { name: "Appearance" }).getByRole("button", { name: "Dark" }),
  ).toHaveAttribute("aria-pressed", "true");

  await section(page, "Identity").getByRole("group", { name: "Appearance" }).getByRole("button", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(244, 243, 239)");
});

for (const [tab, heading] of [
  ["llm", "LLM providers"],
  ["feed", "Feed"],
  ["karakeep", "Karakeep"],
  ["summaries", "Summaries"],
] as const) {
  test(`/settings?tab=${tab} lands on the ${heading} section`, async ({ page }) => {
    // Short enough that no section is in view without scrolling to it.
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.goto(`/settings?tab=${tab}`);
    const target = section(page, new RegExp(`^${heading}`));
    await expect(target.getByRole("heading", { level: 2 })).toBeInViewport();
    await expect(nav(page).getByRole("link", { name: new RegExp(`^${heading}`) })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });
}

test("a nav link scrolls to its section", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/settings");
  await nav(page).getByRole("link", { name: /^Feed/ }).click();
  await expect(section(page, "Feed").getByRole("heading", { level: 2 })).toBeInViewport();
  await expect(page).toHaveURL(/#feed$/);
});

test("Karakeep: the webhook URL is shown, the bearer token only on Show, and a key can be set", async ({ page }) => {
  await page.goto("/settings");
  const karakeep = section(page, "Karakeep");
  await expect(karakeep.locator(".srow", { hasText: "Webhook URL" })).toContainText("/webhook/karakeep");
  const token = karakeep.locator(".srow", { hasText: "Bearer token" });
  await expect(token).toContainText("Hidden");
  await token.getByRole("button", { name: "Show" }).click();
  await expect(token.locator(".srow-text")).toHaveText(/^[0-9a-f]{16,}$/);
  await expect(token.getByRole("button", { name: "Hide" })).toHaveAttribute("aria-pressed", "true");

  const key = karakeep.locator(".srow", { hasText: /^API key/ });
  await expect(key).toContainText("Not configured");
  await expect(karakeep.locator(".srow", { hasText: "Bulk import" })).toContainText("Set the API key to enable it.");
  await key.getByRole("button", { name: "Set" }).click();
  await expect(key.getByLabel("Karakeep API key")).toBeFocused();
  await expect(key.getByRole("button", { name: "Save" })).toBeDisabled();
  await key.getByRole("button", { name: "Cancel" }).click();
  await expect(key).toContainText("Not configured");
});

test("Feed shows the Atom URL with a copy button", async ({ page }) => {
  await page.goto("/settings");
  const feed = section(page, "Feed");
  await expect(feed.locator(".srow-text")).toHaveText(/\/feed\/atom\/[0-9a-f]+$/);
  await expect(feed.getByRole("button", { name: "Copy" })).toBeVisible();
});

test("Summaries: the short prompt is built in, medium and long open for editing with the structured default", async ({
  page,
}) => {
  await page.goto("/settings");
  const summaries = section(page, /^Summaries/);
  await expect(summaries.getByRole("heading", { level: 2 })).toContainText("Applies to everyone");
  await expect(summaries.locator(".srow", { hasText: "Short prompt" })).toContainText("Built-in");
  await expect(summaries.locator(".srow", { hasText: "Short prompt" }).getByRole("button")).toHaveCount(0);

  const medium = summaries.locator(".srow", { hasText: "Medium prompt" });
  await expect(medium).toContainText("Default");
  await medium.getByRole("button", { name: "Edit" }).click();
  const field = medium.getByLabel("Medium prompt");
  await expect(field).toHaveValue(/"in_short"/);
  await expect(field).toHaveValue(/\{\{TRANSCRIPT\}\}/);
  await expect(medium.getByRole("button", { name: "Save" })).toBeDisabled();
  await field.fill("changed");
  await expect(medium.getByRole("button", { name: "Save" })).toBeEnabled();
  await medium.getByRole("button", { name: "Close" }).click();
  await expect(medium.getByLabel("Medium prompt")).toHaveCount(0);

  await expect(summaries.locator(".srow", { hasText: "Long prompt" }).getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(summaries.locator(".srow", { hasText: "Placeholders" })).toContainText("{{TITLE}}");
});

test("Summaries: saving a prompt sends it for its level, and an edited one can be reset", async ({ page }) => {
  let custom = "";
  const sent: unknown[] = [];
  await page.route("**/api/v1/settings/prompts*", async (route) => {
    if (route.request().method() === "GET") {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: custom ? { ...body, medium: custom } : body });
      return;
    }
    const body = route.request().postDataJSON();
    sent.push(body);
    custom = body.prompt;
    await route.fulfill({ json: { status: "saved" } });
  });
  await page.goto("/settings");
  const medium = section(page, /^Summaries/).locator(".srow", { hasText: "Medium prompt" });
  await medium.getByRole("button", { name: "Edit" }).click();
  await medium.getByLabel("Medium prompt").fill("My own prompt {{TRANSCRIPT}}");
  await medium.getByRole("button", { name: "Save" }).click();
  await expect(medium).toContainText("Edited");
  expect(sent[0]).toMatchObject({ level: "medium", source: "youtube", prompt: "My own prompt {{TRANSCRIPT}}" });

  await medium.getByRole("button", { name: "Reset to default" }).click();
  await expect(medium).toContainText("Default");
  expect(sent[1]).toMatchObject({ level: "medium", prompt: "" });
});

test("Summaries: Consolidate topics asks first and reports what was merged", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/v1/videos/consolidate-topics", async (route) => {
    calls++;
    await route.fulfill({ json: { before: 838, after: 412, merged: 426, updated_videos: 301 } });
  });
  await page.goto("/settings");
  const summaries = section(page, /^Summaries/);
  await summaries.getByRole("button", { name: "Consolidate topics" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Consolidate topic tags?");
  expect(calls).toBe(0);
  await dialog.getByRole("button", { name: "Consolidate" }).click();
  await expect(summaries.getByRole("status")).toHaveText("838 → 412 tags · 426 merged · 301 videos updated.");
  expect(calls).toBe(1);
});

test("LLM providers: admin only, keys hidden once set, and the provider follows the keys", async ({ page }) => {
  const saved: unknown[] = [];
  let llm = {
    mistral_configured: true,
    anthropic_configured: false,
    embedding_model: "mistral-embed",
    provider: "mistral",
  };
  await page.route("**/api/v1/settings/llm", async (route) => {
    if (route.request().method() !== "GET") {
      const body = route.request().postDataJSON();
      saved.push(body);
      if (body.anthropic_api_key) llm = { ...llm, anthropic_configured: true };
      if (body.provider) llm = { ...llm, provider: body.provider };
    }
    await route.fulfill({ json: llm });
  });
  await page.goto("/settings");
  const section_ = section(page, /^LLM providers/);
  await expect(section_.getByRole("heading", { level: 2 })).toContainText("Admin only");
  await expect(section_.locator(".srow", { hasText: "Mistral key" })).toContainText("Configured, hidden");
  await expect(section_.locator(".srow", { hasText: "Embedding model" })).toContainText("mistral-embed");
  await expect(section_.getByLabel("Summary provider").getByRole("option")).toHaveText(["Mistral"]);

  const anthropic = section_.locator(".srow", { hasText: "Anthropic key" });
  await anthropic.getByRole("button", { name: "Set key" }).click();
  await anthropic.getByLabel("Anthropic key").fill("sk-test");
  await anthropic.getByRole("button", { name: "Save" }).click();
  await expect(anthropic).toContainText("Configured, hidden");
  await expect(anthropic.getByRole("button", { name: "Remove" })).toBeVisible();
  expect(saved[0]).toEqual({ anthropic_api_key: "sk-test" });

  await section_.getByLabel("Summary provider").selectOption("claude");
  await expect.poll(() => saved[1]).toEqual({ provider: "claude" });
});

test("a member sees neither the admin sections nor their nav entries", async ({ page }) => {
  await withFeatures(page, { is_admin: false });
  await page.goto("/settings");
  await expect(section(page, /^Summaries/)).toBeVisible();
  await expect(section(page, /^LLM providers/)).toHaveCount(0);
  await expect(nav(page).getByRole("link", { name: /LLM providers/ })).toHaveCount(0);
  await expect(page.locator(".phead-status")).not.toContainText("Admin");
});

test("one section's failing query costs that section a row, with Retry; the others render", async ({ page }) => {
  let fail = true;
  await page.route("**/api/v1/settings/karakeep", async (route) => {
    if (fail) await route.fulfill({ status: 502, json: { error: "Karakeep answered 502 Bad Gateway." } });
    else await route.continue();
  });
  await page.goto("/settings");
  const karakeep = section(page, "Karakeep");
  // The query retries before it gives up.
  await expect(karakeep.getByRole("alert")).toContainText("Karakeep answered 502 Bad Gateway.", { timeout: 20_000 });
  await expect(karakeep.locator(".srow", { hasText: "Webhook URL" })).toHaveCount(0);
  // The sections above and below are untouched.
  await expect(section(page, "Identity").locator(".srow", { hasText: "Account" })).toBeVisible();
  await expect(section(page, "Feed").getByRole("button", { name: "Copy" })).toBeVisible();

  fail = false;
  await karakeep.getByRole("button", { name: "Retry" }).click();
  await expect(karakeep.locator(".srow", { hasText: "Webhook URL" })).toBeVisible();
});

// ── With application login ──────────────────────────────────────────────────

const ACCOUNT = {
  user_id: 2,
  login: "alex",
  methods: ["oidc", "password"],
  password_username: "alex",
  sessions: [
    {
      id: 1,
      method: "oidc",
      login: "alex",
      created_at: "2026-11-20T09:00:00Z",
      expires_at: "2026-12-20T09:00:00Z",
      last_used_at: "2026-11-29T07:42:00Z",
      client_ip: "100.101.4.12",
      user_agent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0",
      current: true,
    },
    {
      id: 2,
      method: "password",
      login: "alex",
      created_at: "2026-11-21T09:00:00Z",
      expires_at: "2026-12-21T09:00:00Z",
      last_used_at: "2026-11-28T22:10:00Z",
      client_ip: "100.88.17.3",
      user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile Safari/604.1",
      current: false,
    },
  ],
  identities: [
    {
      issuer: "https://idp.example.ts.net",
      subject: "alex-sub",
      email: "alex@example.org",
      created_at: "2026-09-14T09:00:00Z",
      can_unlink: true,
    },
  ],
};

const TOKENS = [
  {
    id: 7,
    name: "claude.ai connector",
    scopes: ["mcp"],
    created_at: "2026-10-03T09:00:00Z",
    expires_at: "0001-01-01T00:00:00Z",
    last_used_at: "2026-11-29T06:00:00Z",
    expired: false,
  },
  {
    id: 8,
    name: "Grafana export",
    scopes: ["api"],
    created_at: "2026-08-12T09:00:00Z",
    expires_at: "2026-11-10T09:00:00Z",
    last_used_at: "2026-11-09T09:00:00Z",
    expired: true,
  },
];

const USERS = [
  {
    id: 2,
    login: "alex",
    display_name: "Alex Berger",
    is_admin: true,
    created_at: "2026-01-01T00:00:00Z",
    last_seen: "2026-11-29T07:00:00Z",
    items: 544,
    password_username: "alex",
    identities: [],
  },
  {
    id: 1,
    login: "local",
    display_name: "",
    is_admin: false,
    created_at: "2026-01-01T00:00:00Z",
    last_seen: "2026-10-02T07:00:00Z",
    items: 0,
    password_username: "",
    identities: [],
  },
  {
    id: 5,
    login: "jo@example.org",
    display_name: "",
    is_admin: false,
    disabled_at: "2026-10-01T00:00:00Z",
    created_at: "2026-01-01T00:00:00Z",
    last_seen: "2026-09-30T07:00:00Z",
    items: 0,
    password_username: "",
    identities: [],
  },
];

async function withLogin(page: Page, opts: { admin?: boolean } = {}) {
  await withFeatures(page, {
    auth_enabled: true,
    auth_method: "oidc",
    is_admin: opts.admin ?? true,
    user_id: 2,
    login: "alex",
    display_name: "Alex Berger",
  });
  await page.route("**/auth/methods", (route) =>
    route.fulfill({
      json: { methods: [{ type: "oidc", display_name: "tsidp", start_url: "/auth/oidc/start" }, { type: "password" }] },
    }),
  );
  await page.route("**/api/v1/account", (route) => route.fulfill({ json: ACCOUNT }));
  await page.route("**/api/v1/account/tokens", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      await route.fulfill({
        json: { id: 9, name: body.name, scopes: body.scopes, token: "vimmary_pat_4hT9qLm2Zx8RvB1nKc7WfY3sPd6Ge0JaQu5" },
      });
      return;
    }
    await route.fulfill({ json: { tokens: TOKENS } });
  });
  await page.route("**/api/v1/admin/users", (route) => route.fulfill({ json: { users: USERS } }));
  await page.route("**/api/v1/admin/account-policy", (route) =>
    route.fulfill({ json: { mode: "oidc_auto", email_domains: ["example.org"] } }),
  );
}

test("with application login the account sections appear: login, password, linked logins, sessions", async ({ page }) => {
  await withLogin(page);
  await page.goto("/settings");
  for (const name of ["Account", "Password", "Linked logins", "Sessions", "Access tokens", "Users", "New user", "New accounts"]) {
    await expect(nav(page).getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await expect(page.locator(".phead-status")).toContainText("via single sign-on");

  const account = section(page, "Account");
  await expect(account.locator(".srow", { hasText: "Signed in by" })).toContainText("tsidp");
  await expect(account.getByRole("button", { name: "Sign out" })).toBeVisible();

  const password = section(page, "Password");
  await expect(password.getByRole("button", { name: "Change password" })).toBeDisabled();
  await password.locator(".srow", { hasText: "Current" }).locator("input").fill("old password 123");
  await password.locator(".srow", { hasText: "New" }).locator("input").fill("new password 1234");
  await password.locator(".srow", { hasText: "Repeat" }).locator("input").fill("something else");
  await expect(password).toContainText("The passwords do not match.");
  await expect(password.getByRole("button", { name: "Change password" })).toBeDisabled();
  await password.locator(".srow", { hasText: "Repeat" }).locator("input").fill("new password 1234");
  await expect(password.getByRole("button", { name: "Change password" })).toBeEnabled();

  const linked = section(page, "Linked tsidp logins");
  await expect(linked.locator(".srow", { hasText: "alex@example.org" })).toContainText("idp.example.ts.net");
  await expect(linked.getByRole("button", { name: "Unlink" })).toBeEnabled();
  await expect(linked.getByRole("button", { name: "Link a tsidp login" })).toBeVisible();

  const sessions = section(page, "Sessions");
  const here = sessions.locator(".srow", { hasText: "Firefox on macOS" });
  await expect(here).toContainText("This browser");
  await expect(here).toContainText("100.101.4.12");
  await expect(here.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(sessions.locator(".srow", { hasText: "Safari on iOS" }).getByRole("button", { name: "Revoke" })).toBeVisible();
});

test("revoking another browser's session asks the server for that session", async ({ page }) => {
  await withLogin(page);
  let revoked = "";
  await page.route("**/api/v1/account/sessions/*", async (route) => {
    revoked = new URL(route.request().url()).pathname;
    await route.fulfill({ json: { status: "revoked" } });
  });
  await page.goto("/settings?tab=sessions");
  await section(page, "Sessions").locator(".srow", { hasText: "Safari on iOS" }).getByRole("button", { name: "Revoke" }).click();
  await expect.poll(() => revoked).toBe("/api/v1/account/sessions/2");
});

test("access tokens: listed with scope and expiry, and a new one is shown once", async ({ page }) => {
  await withLogin(page);
  await page.goto("/settings?tab=tokens");
  const tokens = section(page, "Access tokens");
  await expect(tokens.locator(".srow", { hasText: "claude.ai connector" })).toContainText("no expiry");
  const expired = tokens.locator(".srow", { hasText: "Grafana export" });
  await expect(expired).toContainText("expired");
  await expect(expired.getByRole("button", { name: "Revoke" })).toBeVisible();

  await expect(tokens.getByRole("button", { name: "Create token" })).toBeDisabled();
  await tokens.getByLabel("Token name").fill("laptop MCP");
  await tokens.getByRole("button", { name: "Create token" }).click();
  const once = tokens.getByRole("status");
  await expect(once).toContainText("Copy it now · shown once");
  await expect(once.getByTestId("new-token")).toHaveText("vimmary_pat_4hT9qLm2Zx8RvB1nKc7WfY3sPd6Ge0JaQu5");
  await expect(once.getByRole("button", { name: "Copy" })).toBeVisible();
});

test("Users: accounts with their state and actions, the built-in user undeletable, and the new-account rule", async ({
  page,
}) => {
  await withLogin(page);
  await page.goto("/settings?tab=users");
  const users = section(page, /^Users/);
  const me = users.locator(".srow", { hasText: "544" });
  await expect(me).toContainText("Admin");
  await expect(me).toContainText("You");
  await expect(me.getByRole("button", { name: "Reset password" })).toBeVisible();
  await expect(me.getByRole("button", { name: "Disable" })).toHaveCount(0);

  const local = users.locator(".srow", { hasText: "built-in" });
  await expect(local.getByRole("button", { name: "Set password" })).toBeVisible();
  await expect(local.getByRole("button", { name: "Make admin" })).toBeVisible();
  await expect(local.getByRole("button", { name: "Delete" })).toHaveCount(0);

  const jo = users.locator(".srow", { hasText: "jo@example.org" });
  await expect(jo).toContainText("Disabled");
  await expect(jo.getByRole("button", { name: "Enable" })).toBeVisible();
  await jo.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("dialog")).toContainText("Delete this user?");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  await jo.getByRole("button", { name: "Set password" }).click();
  await expect(jo.getByLabel("New password for jo@example.org")).toBeFocused();

  const create = section(page, /^New user/);
  await expect(create.getByRole("button", { name: "Create user" })).toBeDisabled();

  const policy = section(page, /^New accounts/);
  await expect(policy.getByRole("heading", { level: 2 })).toContainText("Admin only");
  await expect(
    policy.getByRole("group", { name: "Rule" }).getByRole("button", { name: "First tsidp login creates one" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(policy.getByLabel("Email domains")).toHaveValue("example.org");
  await policy.getByRole("group", { name: "Rule" }).getByRole("button", { name: "Admin creates accounts" }).click();
  await expect(policy.getByLabel("Email domains")).toHaveCount(0);
  await expect(policy.getByRole("button", { name: "Save" })).toBeEnabled();
});

test("a member with application login has the account sections and none of the admin ones", async ({ page }) => {
  await withLogin(page, { admin: false });
  await page.goto("/settings");
  await expect(section(page, "Sessions")).toBeVisible();
  await expect(section(page, "Access tokens")).toBeVisible();
  for (const name of ["LLM providers", "Users", "New user", "New accounts"]) {
    await expect(nav(page).getByRole("link", { name: new RegExp(`^${name}`) })).toHaveCount(0);
  }
});

// ── With cast2md ────────────────────────────────────────────────────────────

test("Podcasts: a feed's depth offers Short, Medium and Long and is saved for the feed", async ({ page }) => {
  await withFeatures(page, { podcasts: true });
  let feed = {
    feed_id: "12",
    title: "Tiefenschärfe",
    episode_count: 118,
    completed_count: 112,
    transcribable_count: 6,
    subscribed: true,
    detail_level: "medium",
    initial_backfill: 5,
    initialized: true,
    summarized_count: 37,
    last_polled_at: "2026-11-29T06:00:00Z",
    last_error: "cast2md answered 503 Service Unavailable while listing episodes.",
  };
  const sent: unknown[] = [];
  await page.route("**/api/v1/podcasts/feeds", (route) => route.fulfill({ json: { feeds: [feed] } }));
  await page.route("**/api/v1/podcasts/feeds/12", async (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    feed = { ...feed, detail_level: body.detail_level ?? feed.detail_level };
    await route.fulfill({ json: feed });
  });
  await page.goto("/settings?tab=podcasts");
  const podcasts = section(page, "Podcasts");
  await expect(nav(page).getByRole("link", { name: /^Podcasts/ })).toBeVisible();
  const row = podcasts.locator(".sfeed", { hasText: "Tiefenschärfe" });
  await expect(row.getByRole("switch", { name: "Subscribe to Tiefenschärfe" })).toHaveAttribute("aria-checked", "true");
  await expect(row).toContainText("112 of 118 transcribed in cast2md · 37 summarized here");
  await expect(row).toContainText("cast2md answered 503 Service Unavailable while listing episodes.");
  await expect(row.getByRole("button", { name: /Summarize all\s*112/ })).toBeEnabled();
  await expect(row.getByRole("button", { name: /Transcribe all\s*6/ })).toBeEnabled();
  await expect(row.getByRole("button", { name: "Backfill" })).toBeEnabled();

  const depth = row.getByLabel("Depth");
  await expect(depth.getByRole("option")).toHaveText(["Short", "Medium", "Long"]);
  await expect(depth).toHaveValue("medium");
  await depth.selectOption({ label: "Short" });
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ enabled: true, detail_level: "short" });

  await row.getByRole("button", { name: /Summarize all/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Summarize the whole feed?");
});

test("Settings fits a phone without scrolling sideways, with the nav as a row of links", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings");
  await expect(nav(page).getByRole("link", { name: /^Karakeep/ })).toBeVisible();
  await expect(section(page, /^LLM providers/)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
