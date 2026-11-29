import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.ts";

// The fixture instance has no auth block: /auth/methods and /auth/me answer
// 404. The states of an instance with login are put in their place.

interface Method {
  type: "oidc" | "password";
  display_name?: string;
  start_url?: string;
}

async function withLogin(page: Page, methods: Method[], session: { login: string } | null = null) {
  await page.route("**/auth/methods", (route) => route.fulfill({ json: { methods } }));
  await page.route("**/auth/me", (route) =>
    session
      ? route.fulfill({ json: { ...session, display_name: session.login } })
      : route.fulfill({ status: 401, json: { error: "no session" } }),
  );
}

const OIDC: Method = { type: "oidc", display_name: "tsidp", start_url: "/auth/oidc/start" };
const PASSWORD: Method = { type: "password" };

test("without a login configured the page says so and leads into the app", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in", level: 1 })).toBeVisible();
  await expect(page.getByText("This instance has no login. It identifies you through Tailscale.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open vimmary" })).toHaveAttribute("href", "/");
  // Outside the shell: the wordmark, and no nav that would ask for the inbox.
  await expect(page.getByRole("link", { name: "vimmary", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("with both methods the provider button comes first and the password form second", async ({ page }) => {
  await withLogin(page, [OIDC, PASSWORD]);
  await page.goto("/login?next=%2Fstats");
  await expect(page.getByRole("link", { name: "Sign in with tsidp" })).toHaveAttribute(
    "href",
    "/auth/oidc/start?next=%2Fstats",
  );
  await expect(page.getByText("or with a password")).toBeVisible();
  await expect(page.getByLabel("Username")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeDisabled();
});

test("a wrong password is reported under the field, a right one enters at the return path", async ({ page }) => {
  await withLogin(page, [PASSWORD]);
  let attempts = 0;
  await page.route("**/auth/login", async (route) => {
    attempts++;
    if (attempts === 1) await route.fulfill({ status: 401, json: { error: "invalid credentials" } });
    else await route.fulfill({ status: 204 });
  });
  await page.goto("/login?next=%2Fstats");
  await page.getByLabel("Username").fill("alex");
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Wrong username or password.");
  await expect(page.getByLabel("Password")).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/login\?next=%2Fstats$/);

  await page.getByLabel("Password").fill("the right password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/stats$/);
});

for (const [status, message] of [
  [403, "This account is disabled or has no access."],
  [429, "Too many failed attempts. Wait a few minutes and try again."],
] as const) {
  test(`a ${status} from the login endpoint is put in words`, async ({ page }) => {
    await withLogin(page, [PASSWORD]);
    await page.route("**/auth/login", (route) => route.fulfill({ status, json: { error: "refused" } }));
    await page.goto("/login");
    await page.getByLabel("Username").fill("alex");
    await page.getByLabel("Password").fill("some password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText(message);
  });
}

test("with the provider as the only method the page hands over at once", async ({ page }) => {
  await withLogin(page, [OIDC]);
  await page.route("**/auth/oidc/start*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>provider</title><p>provider page</p>" }),
  );
  await page.goto("/login?next=%2Fsettings");
  await expect(page).toHaveURL(/\/auth\/oidc\/start\?next=%2Fsettings$/);
});

test("after sign-out the page waits for a click instead of handing over", async ({ page }) => {
  await withLogin(page, [OIDC]);
  let started = false;
  await page.route("**/auth/oidc/start*", async (route) => {
    started = true;
    await route.fulfill({ contentType: "text/html", body: "provider" });
  });
  await page.goto("/login?signed_out=1");
  await expect(page.getByRole("status")).toHaveText("You are signed out.");
  await expect(page.getByRole("link", { name: "Sign in with tsidp" })).toBeVisible();
  await expect(page).toHaveURL(/\/login\?signed_out=1$/);
  expect(started).toBe(false);
});

test("an error code from the provider is explained and stops the hand-over", async ({ page }) => {
  await withLogin(page, [OIDC]);
  await page.goto("/login?error=no_account");
  await expect(page.getByRole("alert")).toContainText("Sign-in failed.");
  await expect(page.getByRole("alert")).toContainText(
    "There is no vimmary account for this login, or it is disabled. Ask the admin for access.",
  );
  await expect(page.getByRole("link", { name: "Sign in with tsidp" })).toBeVisible();
  await expect(page).toHaveURL(/\/login\?error=no_account$/);
});

test("a browser that is signed in already is offered the way on", async ({ page }) => {
  await withLogin(page, [OIDC, PASSWORD], { login: "alex" });
  await page.goto("/login?next=%2Fstats");
  await expect(page.getByText("Signed in as alex.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/stats");
  await expect(page.getByLabel("Username")).toHaveCount(0);
});

test("the return path never leaves the instance", async ({ page }) => {
  await withLogin(page, [OIDC, PASSWORD], { login: "alex" });
  await page.goto("/login?next=%2F%2Fevil.example%2F");
  await expect(page.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/");
});
