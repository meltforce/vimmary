import { test as base, expect, type Page } from "@playwright/test";

// Every test fails on an uncaught exception in the page. Console messages
// about failed resource loads do not count: the fixture thumbnails point at
// YouTube IDs that do not exist.
export const test = base.extend<{ pageErrors: Error[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: Error[] = [];
      page.on("pageerror", (err) => errors.push(err));
      await use(errors);
      // A page that polls can have a request inside a route handler when the
      // test ends; without this the handler's fetch fails the finished test
      // with "Response has been disposed".
      await page.unrouteAll({ behavior: "ignoreErrors" });
      expect(errors.map((e) => e.message)).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

// What /api/v1/config/features answers decides which parts of the UI exist.
// The instance under test has no auth block and no cast2md, so a test that
// needs either puts the answer of an instance that has it in its place.
export async function withFeatures(page: Page, patch: Record<string, unknown>) {
  await page.route("**/api/v1/config/features", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), ...patch } });
  });
}
