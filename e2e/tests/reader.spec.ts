import type { Page } from "@playwright/test";
import { test, expect, withFeatures } from "./fixtures.ts";

// The fixture with structured summaries at short and medium, long missing,
// and a timed transcript; and one that is prose, as rows from before the
// structured format are.
const STRUCTURED = "Fixture: Postgres indexes in fifteen minutes";
const PROSE = "Fixture: Context cancellation in Go";

async function idOf(page: Page, title: string): Promise<string> {
  const list = await (await page.request.get("/api/v1/videos")).json();
  const row = list.videos.find((v: { title: string }) => v.title === title);
  expect(row, `fixture ${title}`).toBeTruthy();
  return row.id;
}

// Replaces fields of the detail answer, for states the fixtures do not have.
async function patchDetail(page: Page, id: string, patch: (detail: Record<string, unknown>) => Record<string, unknown>) {
  await page.route(`**/api/v1/videos/${id}`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, json: patch(await response.json()) });
  });
}

test("a structured summary is laid out as in short, key points, chapters and things to try", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await page.goto(`/video/${id}`);

  await expect(page.getByRole("heading", { name: STRUCTURED, level: 1 })).toBeVisible();
  const article = page.getByRole("article");
  await expect(article.getByRole("heading", { name: "In short" })).toBeVisible();
  await expect(article.getByText("A B-tree index serves most queries")).toBeVisible();
  await expect(article.getByRole("heading", { name: "Key points" })).toBeVisible();
  await expect(article.getByText("B-tree is the default for a reason.")).toBeVisible();
  await expect(article.getByRole("link", { name: "Jump to 1:35" }).first()).toBeVisible();
  await expect(article.getByRole("heading", { name: "Chapter by chapter" })).toBeVisible();
  await expect(article.getByRole("heading", { name: "Partial indexes", level: 3 })).toBeVisible();
  await expect(article.getByRole("heading", { name: "Things to try" })).toBeVisible();
  // Generation info is in the footer, with Resummarize beside it.
  const footer = article.locator("footer");
  await expect(footer).toContainText(/^Medium · English · fixture/);
  await expect(footer.getByRole("button", { name: /Resummarize/ })).toBeVisible();

  // Head row: back link, channel, type, length; actions.
  await expect(page.getByRole("main").getByRole("link", { name: "Today" })).toHaveAttribute("href", "/");
  await expect(page.getByRole("main").getByRole("link", { name: "Fixture Engineering" })).toHaveAttribute(
    "href",
    "/library?channel=Fixture%20Engineering",
  );
  await expect(page.getByText("15 min", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "YouTube" })).toHaveAttribute("href", /youtube\.com\/watch\?v=fxTalk00001/);
});

test("the rail has the player entry, the chapter list, three topics and the rest behind +N", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await page.goto(`/video/${id}`);
  const rail = page.getByRole("complementary", { name: "Video and navigation" });

  await expect(rail.getByRole("link", { name: /Play the video here/ })).toBeVisible();
  await expect(rail.getByRole("link", { name: /Transcript/ })).toContainText("words");
  const chapters = rail.getByRole("navigation", { name: "Chapters" });
  await expect(chapters.getByRole("link")).toHaveCount(6);
  await expect(chapters.getByRole("link", { name: /Why indexes/ })).toHaveAttribute("aria-current", "true");

  await expect(rail.getByRole("link", { name: "postgres" })).toHaveAttribute("href", "/library?topic=postgres");
  await expect(rail.getByRole("link", { name: "sql" })).toHaveCount(0);
  await rail.getByRole("button", { name: "Show 1 more topics" }).click();
  await expect(rail.getByRole("link", { name: "sql" })).toBeVisible();
});

test("the chapter list follows the scroll position and jumps to a chapter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const id = await idOf(page, STRUCTURED);
  await page.goto(`/video/${id}`);
  const chapters = page.getByRole("complementary").getByRole("navigation", { name: "Chapters" });

  await chapters.getByRole("link", { name: /Partial indexes/ }).click();
  await expect(page).toHaveURL(/#ch-05$/);
  await expect(page.locator("#ch-05")).toBeInViewport();
  await expect(chapters.getByRole("link", { name: /Partial indexes/ })).toHaveAttribute("aria-current", "true");
  await expect(chapters.getByRole("link", { name: /Why indexes/ })).not.toHaveAttribute("aria-current", "true");
});

test("a stored depth switches at once: Short drops the chapters and changes the read time", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/summaries/")) posts++;
  });
  await page.goto(`/video/${id}`);
  const length = page.getByRole("group", { name: "Summary length" });
  await expect(length.getByRole("button", { name: "Medium" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("2 min read")).toBeVisible();

  await length.getByRole("button", { name: "Short" }).click();
  await expect(page).toHaveURL(/\?depth=short$/);
  await expect(length.getByRole("button", { name: "Short" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("1 min read")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Key points" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Chapter by chapter" })).toHaveCount(0);
  await expect(page.getByRole("article").locator("footer")).toContainText(/^Short · /);
  // The chapter list stays as a table of contents.
  await expect(page.getByRole("complementary").getByRole("navigation", { name: "Chapters" }).getByRole("link")).toHaveCount(6);
  expect(posts).toBe(0);
});

test("picking a depth that is not stored starts it, shows progress and keeps the current depth", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  let started = false;
  await page.route(`**/api/v1/videos/${id}/summaries/long`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    started = true;
    await route.fulfill({ status: 202, json: { depth: "long", state: "generating", started_at: new Date().toISOString() } });
  });
  await patchDetail(page, id, (detail) => {
    if (!started) return detail;
    const depths = (detail.depths as { depth: string }[]).map((d) =>
      d.depth === "long" ? { depth: "long", state: "generating", started_at: new Date().toISOString() } : d,
    );
    return { ...detail, depths };
  });

  await page.goto(`/video/${id}`);
  await expect(page.getByText("Long: not generated. Picking it writes one (about 40 s). Short and Medium are stored and switch instantly.")).toBeVisible();
  await page.getByRole("button", { name: "Long, not generated yet. Picking it generates a long summary." }).click();

  await expect(page.getByRole("button", { name: "Long, generating" })).toHaveAttribute("aria-busy", "true");
  const status = page.getByRole("status").filter({ hasText: "Generating Long" });
  await expect(status).toContainText("Medium stays here meanwhile. Long opens when it is done and is kept afterwards.");
  await expect(page.getByRole("group", { name: "Summary length" }).getByRole("button", { name: "Medium" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Chapter by chapter" })).toBeVisible();
});

test("a depth that failed says so with the server's message", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await patchDetail(page, id, (detail) => ({
    ...detail,
    depths: (detail.depths as { depth: string }[]).map((d) =>
      d.depth === "long" ? { depth: "long", state: "failed", error: "generate summary: 529 overloaded_error" } : d,
    ),
  }));
  await page.goto(`/video/${id}`);
  const alert = page.getByRole("alert").filter({ hasText: "Long was not written." });
  await expect(alert).toContainText("generate summary: 529 overloaded_error");
  await expect(page.getByRole("heading", { name: "In short" })).toBeVisible();
});

test("opening an unread summary reports it as read", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await patchDetail(page, id, (detail) => {
    const { read_at: _read, ...unread } = detail;
    return unread;
  });
  const marked = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith(`/api/v1/videos/${id}/read`));
  await page.goto(`/video/${id}`);
  await marked;
  const after = await (await page.request.get(`/api/v1/videos/${id}`)).json();
  expect(after.read_at).toBeTruthy();
});

test("a summary from before the structured format renders as prose with its key points", async ({ page }) => {
  const id = await idOf(page, PROSE);
  await page.goto(`/video/${id}`);
  const article = page.getByRole("article");
  await expect(article.getByRole("heading", { name: "Overview", level: 2 })).toBeVisible();
  await expect(article.getByRole("heading", { name: "In short" })).toHaveCount(0);
  await expect(article.getByRole("heading", { name: "Key points" })).toBeVisible();
  await expect(article.getByText("Context is the first argument")).toBeVisible();
  // Its own depth is stored; the other two can be written.
  const length = page.getByRole("group", { name: "Summary length" });
  await expect(length.getByRole("button", { name: "Long", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(length.getByRole("button", { name: /Short, not generated yet/ })).toBeVisible();
});

test("a prose summary offers a rewrite in the current format, which resummarizes its depth", async ({ page }) => {
  const id = await idOf(page, PROSE);
  let body: unknown = null;
  await page.route(`**/api/v1/videos/${id}/resummarize`, async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 202, json: { status: "processing", level: "deep" } });
  });
  await page.goto(`/video/${id}`);
  const note = page.getByRole("complementary", { name: "Older summary format" });
  await expect(note).toContainText("older prose format");
  await note.getByRole("button", { name: "Rewrite" }).click();
  await expect.poll(() => body).toMatchObject({ level: "deep" });
});

test("where a custom prompt keeps the prose format the note points at the prompt instead of a rewrite", async ({ page }) => {
  const id = await idOf(page, PROSE);
  await page.route("**/api/v1/settings/prompts?source=youtube", (route) =>
    route.fulfill({
      json: {
        source: "youtube",
        medium: "default medium, in_short",
        deep: 'Answer as {"text": "..."}',
        default_medium: "default medium, in_short",
        default_deep: "default deep, in_short",
      },
    }),
  );
  await page.goto(`/video/${id}`);
  const note = page.getByRole("complementary", { name: "Older summary format" });
  await expect(note.getByRole("link", { name: "Reset or rewrite the prompt" })).toHaveAttribute(
    "href",
    "/settings?tab=summaries",
  );
  await expect(note.getByRole("button", { name: "Rewrite" })).toHaveCount(0);
});

test("a structured summary carries no older-format note", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await page.goto(`/video/${id}`);
  await expect(page.getByRole("article").getByRole("heading", { name: "In short" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Older summary format" })).toHaveCount(0);
});

test("the menu resummarizes the depth on screen and asks before deleting", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  let body: unknown = null;
  await page.route(`**/api/v1/videos/${id}/resummarize`, async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 202, json: { status: "processing", level: "medium" } });
  });
  await page.goto(`/video/${id}`);

  await page.getByRole("button", { name: "More: resummarize, delete" }).click();
  const menu = page.getByRole("menu", { name: "More" });
  await expect(menu.getByRole("menuitem", { name: /^Resummarize Regenerates Medium, the depth on screen/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Resummarize with options/ })).toBeVisible();
  await menu.getByRole("menuitem", { name: /^Resummarize Regenerates/ }).click();
  await expect.poll(() => body).toEqual({ level: "medium" });

  await page.getByRole("button", { name: "More: resummarize, delete" }).click();
  await page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: "Delete…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Delete this video?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("resummarize with options sends depth, language and provider", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  let body: unknown = null;
  await page.route(`**/api/v1/videos/${id}/resummarize`, async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 202, json: { status: "processing", level: "deep" } });
  });
  await page.route("**/api/v1/config/providers", (route) =>
    route.fulfill({ json: { providers: ["claude", "mistral"], default: "claude" } }),
  );
  await page.goto(`/video/${id}`);
  await page.getByRole("button", { name: "More: resummarize, delete" }).click();
  await page.getByRole("menuitem", { name: /Resummarize with options/ }).click();
  const dialog = page.getByRole("dialog", { name: "Summarize again" });
  await dialog.getByRole("button", { name: "Long" }).click();
  await dialog.getByLabel("Language").selectOption("de");
  await dialog.getByLabel("Provider").selectOption("mistral");
  await dialog.getByRole("button", { name: "Summarize" }).click();
  await expect.poll(() => body).toEqual({ level: "deep", language: "de", provider: "mistral" });
});

test("a failed row shows the error verbatim in place of the article, with retry and Voxtral", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await patchDetail(page, id, (detail) => ({
    ...detail,
    status: "failed",
    error_message: "summarize: anthropic: 529 overloaded_error (attempt 3 of 3)",
  }));
  let retried = false;
  await page.route(`**/api/v1/videos/${id}/retry`, async (route) => {
    retried = true;
    await route.fulfill({ json: { status: "queued" } });
  });
  await page.goto(`/video/${id}`);
  await expect(page.getByRole("heading", { name: "This summary did not finish." })).toBeVisible();
  await expect(page.getByText("summarize: anthropic: 529 overloaded_error (attempt 3 of 3)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Transcribe with Voxtral" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In short" })).toHaveCount(0);
  await expect(page.getByRole("complementary")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => retried).toBe(true);
});

test("a row without captions offers Voxtral first", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await patchDetail(page, id, (detail) => ({ ...detail, status: "no_captions", error_message: "" }));
  await page.goto(`/video/${id}`);
  await expect(page.getByRole("heading", { name: "YouTube has no transcript for this one." })).toBeVisible();
  const actions = page.getByRole("alert").getByRole("button");
  await expect(actions.first()).toHaveText("Transcribe with Voxtral");
  await expect(actions.nth(1)).toHaveText("Try again");
});

test("a row still in the queue says so and keeps the page", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await patchDetail(page, id, (detail) => ({ ...detail, status: "processing" }));
  await page.goto(`/video/${id}`);
  await expect(page.getByText("running", { exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "still being processed" })).toContainText(
    "This video is still being processed. The page updates itself.",
  );
  await expect(page.getByRole("heading", { name: "In short" })).toBeVisible();
});

test("on a phone the head-row actions are in the menu and the chapters are a row that opens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await idOf(page, STRUCTURED);
  await page.goto(`/video/${id}`);

  await expect(page.getByRole("button", { name: "Copy Markdown" })).toBeHidden();
  await page.getByRole("button", { name: "More: resummarize, delete" }).click();
  const menu = page.getByRole("menu", { name: "More" });
  await expect(menu.getByRole("menuitem", { name: "Copy Markdown" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Open on YouTube" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Download PDF" })).toHaveAttribute(
    "href",
    `/api/v1/videos/${id}/summaries/medium/pdf`,
  );
  await page.keyboard.press("Escape");

  // The player entry comes before the article.
  const player = await page.getByRole("link", { name: /Play the video here/ }).boundingBox();
  const inShort = await page.getByRole("heading", { name: "In short" }).boundingBox();
  expect(player!.y).toBeLessThan(inShort!.y);

  const toc = page.locator("details.toc-narrow");
  await expect(toc.locator("summary")).toContainText("Chapters");
  await expect(toc.locator("summary")).toContainText("6");
  await toc.locator("summary").click();
  await toc.getByRole("link", { name: /GIN/ }).click();
  await expect(page.locator("#ch-03")).toBeInViewport();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("PDF downloads the depth on screen as a file named for the title", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await page.goto(`/video/${id}?depth=short`);
  await expect(page.getByRole("group", { name: "Summary length" }).getByRole("button", { name: "Short" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  const link = page.getByRole("link", { name: "PDF", exact: true });
  await expect(link).toHaveAttribute("href", `/api/v1/videos/${id}/summaries/short/pdf`);
  const downloading = page.waitForEvent("download");
  await link.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Fixture Postgres indexes in fifteen minutes (Short).pdf");
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).subarray(0, 5).toString()).toBe("%PDF-");
});

test("the PDF endpoint serves a prose summary and refuses a depth that is not written", async ({ page }) => {
  const id = await idOf(page, PROSE);
  const pdf = await page.request.get(`/api/v1/videos/${id}/summaries/long/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["content-disposition"]).toMatch(/^attachment; filename=/);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  expect((await page.request.get(`/api/v1/videos/${id}/summaries/short/pdf`)).status()).toBe(404);
  expect((await page.request.get(`/api/v1/videos/${id}/summaries/extra/pdf`)).status()).toBe(400);
});

test("the full transcript downloads as Markdown, with timed paragraphs linked into the video", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await page.goto(`/video/${id}`);

  await page.getByRole("button", { name: "More: resummarize, delete" }).click();
  const item = page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: /Download transcript/ });
  await expect(item).toHaveAttribute("href", `/api/v1/videos/${id}/transcript.md`);
  const downloading = page.waitForEvent("download");
  await item.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Fixture Postgres indexes in fifteen minutes (Transcript).md");
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString();
  expect(text).toContain(`# ${STRUCTURED}`);
  expect(text).toContain("## Transcript");
  expect(text).toMatch(/\*\*\[0:00\]\(https:\/\/www\.youtube\.com\/watch\?v=[^&]+&t=0s\)\*\* Welcome back\./);

  const inline = await page.request.get(`/api/v1/videos/${id}/transcript.md?inline=1`);
  expect(inline.headers()["content-type"]).toBe("text/markdown; charset=utf-8");
  expect(inline.headers()["content-disposition"]).toBeUndefined();
  expect((await page.request.get("/api/v1/videos/00000000-0000-0000-0000-000000000000/transcript.md")).status()).toBe(404);
});

test("the assistant menu opens a new chat with the summary or the transcript in its input", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  await page.addInitScript(() => {
    (window as unknown as { opened: string[] }).opened = [];
    window.open = (url?: string | URL) => {
      (window as unknown as { opened: string[] }).opened.push(String(url));
      return null;
    };
  });
  await page.goto(`/video/${id}`);
  const opened = () => page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  const prompt = (url: string) => new URL(url).searchParams.get("q") ?? "";

  await page.getByRole("button", { name: "Open in Claude" }).click();
  const menu = page.getByRole("menu", { name: "Open in Claude" });
  await menu.getByRole("menuitem", { name: "Summary" }).first().click();
  let urls = await opened();
  expect(urls).toHaveLength(1);
  expect(urls[0]).toMatch(/^https:\/\/claude\.ai\/new\?q=/);
  expect(prompt(urls[0])).toContain(`Summary of "${STRUCTURED}"`);
  expect(prompt(urls[0])).toContain("B-tree");

  await page.getByRole("button", { name: "Open in Claude" }).click();
  const transcript = menu.getByRole("menuitem", { name: /Transcript/ }).first();
  await expect(transcript).toBeEnabled();
  await transcript.click();
  urls = await opened();
  expect(urls).toHaveLength(2);
  expect(prompt(urls[1])).toContain(`Transcript of "${STRUCTURED}"`);
  expect(prompt(urls[1])).toContain("Welcome back.");

  // The assistant is a choice in Settings, kept in this browser.
  await page.goto("/settings?tab=assistant");
  await page.getByRole("group", { name: "Opens in" }).getByRole("button", { name: "ChatGPT" }).click();
  await page.goto(`/video/${id}`);
  await page.getByRole("button", { name: "Open in ChatGPT" }).click();
  const gpt = page.getByRole("menu", { name: "Open in ChatGPT" });
  await expect(gpt.getByText("chatgpt.com")).toBeVisible();
  await gpt.getByRole("menuitem", { name: "Summary" }).click();
  urls = await opened();
  expect(urls).toHaveLength(1);
  expect(urls[0]).toMatch(/^https:\/\/chatgpt\.com\/\?q=/);
  expect(prompt(urls[0])).toContain(`Summary of "${STRUCTURED}"`);
});

test("related rows are listed in the rail with the topic they share", async ({ page }) => {
  const id = await idOf(page, STRUCTURED);
  const other = await idOf(page, PROSE);
  await patchDetail(page, id, (detail) => ({
    ...detail,
    related: [{ id: other, source: "youtube", title: PROSE, channel: "Fixture Engineering", topic: "harness", shared: 1 }],
  }));
  await page.goto(`/video/${id}`);
  const rail = page.getByRole("complementary", { name: "Video and navigation" });
  await expect(rail.getByText("Related in your library")).toBeVisible();
  const link = rail.getByRole("link", { name: new RegExp(PROSE) });
  await expect(link).toContainText("Fixture Engineering · shares “harness”");
  await expect(link).toHaveAttribute("href", `/video/${other}`);
});

// ── A conversation ─────────────────────────────────────────────────────────

const EPISODE = "Fixture Weekly 101: Backups that restore";

// The conversation fields are put into the answer here: in CI the database
// was seeded by the previous image, whose fixture episode has none.
const conversation = {
  people: [
    { name: "Mara Lind", role: "Host" },
    { name: "Jonas Keller", role: "Guest · storage engineer" },
  ],
  disagreements: [
    {
      question: "Do checksums make a restore test unnecessary?",
      positions: [
        { speaker: "Mara Lind", position: "Mostly. A verified checksum shows the copy is intact.", timestamp: null },
        { speaker: "Jonas Keller", position: "No. A checksum verifies the copy, not the procedure.", timestamp: null },
      ],
    },
  ],
  references: [{ text: "restic", kind: "tool" }, { text: "The 3-2-1 backup rule" }],
};

test("an episode is laid out as a conversation: who speaks, where they disagree, segments, takeaways, mentions", async ({
  page,
}) => {
  // The fixture instance has no cast2md; without the flag the episode route
  // is not registered.
  await withFeatures(page, { podcasts: true });
  const list = await (await page.request.get("/api/v1/videos?source=podcast")).json();
  const id = list.videos.find((v: { title: string }) => v.title === EPISODE).id;
  await patchDetail(page, id, (detail) => ({
    ...detail,
    structured: { ...(detail.structured as object), ...conversation },
  }));
  await page.goto(`/podcast/${id}`);

  const article = page.getByRole("article");
  await expect(article.getByRole("heading", { name: "In this conversation" })).toBeVisible();
  await expect(article.getByText("Jonas Keller").first()).toBeVisible();
  await expect(article.getByText("Guest · storage engineer")).toBeVisible();
  await expect(article.getByRole("heading", { name: "Where they disagree" })).toBeVisible();
  await expect(article.getByRole("heading", { name: "Do checksums make a restore test unnecessary?" })).toBeVisible();
  await expect(article.getByText("No. A checksum verifies the copy, not the procedure.")).toBeVisible();
  await expect(article.getByRole("heading", { name: "Segment by segment" })).toBeVisible();
  await expect(article.getByRole("heading", { name: "Chapter by chapter" })).toHaveCount(0);
  await expect(article.getByRole("heading", { name: "Takeaways" })).toBeVisible();
  await expect(article.getByRole("heading", { name: "Mentioned" })).toBeVisible();
  await expect(article.locator(".reader-refs li").first()).toContainText("restic");
  await expect(article.locator(".reader-refs li").first()).toContainText("tool");
  // No timing comes from cast2md, so nothing offers a jump.
  await expect(article.getByRole("link", { name: /^Jump to/ })).toHaveCount(0);

  const rail = page.getByRole("complementary", { name: "Episode and navigation" });
  await expect(rail.getByRole("img", { name: "Cover of Fixture Weekly" })).toBeVisible();
  await expect(rail.getByRole("link", { name: /Play/ })).toHaveCount(0);
  await expect(rail.getByText("Episode", { exact: true })).toBeVisible();
  await expect(rail.locator(".rail-facts")).toContainText("Show");
  await expect(rail.locator(".rail-facts")).toContainText("Fixture Weekly");
  await expect(rail.locator(".rail-facts")).toContainText("55:20");
  await expect(rail.getByRole("navigation", { name: "Segments" }).getByRole("link")).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Listen" })).toHaveAttribute("href", /cast2md\.invalid\/episodes\/fixture-episode-101/);
});
