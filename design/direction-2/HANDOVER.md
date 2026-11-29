# vimmary — Direction 2 handover

Scope: the **Today** screen and the **reading view** (video). Everything else is listed under "Not designed".

Files in this package:

| File | Purpose |
|---|---|
| `HANDOVER.md` | This spec |
| `tokens.css` | Colours, type, radii, layout as CSS custom properties |
| `reference/V2-Home.dc.html` | Markup of the Today mock |
| `reference/V2-Reader.dc.html` | Markup of the reading-view mock |

The reference files are canvas artboards. They do not run standalone (they need the canvas runtime and use `{{ }}` holes, `<sc-if>`, `<sc-for>`), but every element carries its full inline style, so they are the exact source for sizes, spacing and colours. Live version: https://claude.ai/artifact/RYpL66LGntjJyfmB5qaDk8

The mocks were not rendered and checked by me; treat pixel values as intent and adjust where something looks off.

## 1. Principles

1. **The summary is the product.** Text gets the space; thumbnails, stats and status get little.
2. **One reading flow, three depths.** In short → key points → chapters. No tabs that hide content.
3. **Every claim has a timestamp.** It is how the reader checks the summary.
4. **Black does the work, red signals.** Controls are ink-coloured. The accent appears only where something needs attention or is a jump target.
5. **Lines, not boxes.** No cards on the page background; hairlines and one heavy rule structure the page.

## 2. Tokens

See `tokens.css`. Summary:

| Role | Value | Contrast |
|---|---|---|
| Ground | `#F4F3EF` | — |
| Ink | `#1A1917` | 15.8:1 on ground |
| Reading text | `#33312D` | 11.7:1 on ground |
| Muted (meta, labels) | `#5F5D57` | 5.9:1 on ground |
| Accent | `#C4321A` | 4.95:1 on ground, 5.5:1 on white, white on accent 5.5:1 |
| Fill (chips, tracks) | `#E7E5DE` | ink on fill 13.9:1 |
| Hairline / strong line | `#E2E0D9` / `#D5D2C9` | — |

**Do not put accent-coloured text on the fill colour** (4.36:1, fails AA). Accent on fill is only used for the small play glyph inside timestamp buttons.

Type: Inter for UI, Space Grotesk for headings and wordmark, Source Serif 4 for all summary text, system monospace for timestamps, counts, section labels and generation metadata.

## 3. App shell

One header row, wraps on narrow widths: wordmark · nav · search · Add.

- **Nav:** `Today`, `Inbox` (count badge in accent), `Library`, `Channels`. Active item: ink background, white text, radius 8.
- **Search:** one field, max-width 420, placeholder "Search summaries and transcripts", `⌘K` hint.
- **Add:** ink button. Opens the URL input (popover or modal — not designed). Also accept paste of a URL anywhere on the page.

Mapping from the current nav:

| Current | Direction 2 |
|---|---|
| Videos / Podcasts tabs | One feed; type is a filter (All / Videos / Podcasts) |
| Inbox | Unchanged; also the home for Queue / Failed / No captions |
| Channels | Stays |
| Stats, Settings, Logout | Move into a menu (not designed; an avatar or `…` at the far right) |
| "Paste a YouTube URL" field | `Add` button |
| Stat tiles (In library / Last 7 days) | One mono text item in the Today status line; the rest lives in Stats |
| Dark inbox tile | Removed; the nav badge and the status line carry it |

## 4. Today

Container: max-width 1280, horizontal padding `clamp(20px, 4vw, 56px)`.

**Page head** (bottom border 2px ink):
- Left: mono uppercase date in accent ("Sunday · November 29"), below it `Today` at 44px.
- Right, one wrapping line: "1 new summary" · "7 in the inbox" (accent link) · "8 failed" (ink, with warning-triangle icon — not accent, so it is distinguishable from the inbox link) · "544 in library" (mono, muted).

**Two columns** (flex-wrap, gap 40px 56px): feed `flex: 999 1 560px`, filter rail `flex: 1 1 240px; max-width: 300px`. Below ~900px the rail drops under the feed.

**Lead item** = newest summary of the newest day:
- Thumbnail 16:9, max-width 400, radius 12, duration badge bottom right (mono 12, white on black 60%).
- Meta row: unread dot (8px accent) · channel (600, ink) · type · "added 07:28".
- Title 28px Space Grotesk.
- **Full "In short" text**, serif 18/1.55, not truncated.
- Max. two topic chips + mono "8 chapters · 2 min read".

**Day groups:** mono uppercase label with a hairline extending to the right ("Friday · November 27").

**Feed row** (padding 20px 0, bottom hairline, whole row is one link):
- Thumbnail 168×95, radius 8. Podcasts: square 95×95 cover, right-aligned within the same 168px slot so titles line up.
- Meta 12px: channel (600) · type · duration (podcasts) · read state. Unread rows get a 7px accent dot before the channel.
- Title 19px Space Grotesk 600.
- Teaser serif 16/1.5 — the first one or two sentences of "In short". No topic chips in rows.

**"Earlier days"** button loads the next days.

**Filter rail:**
- Type segmented control (All / Videos / Podcasts).
- Channels: top 5 by count, avatar 24px, name, mono count. "All channels" link.
- Topics: top 5 by count as plain text rows with mono count. "All topics" link. No chip cloud.

Not on Today: Queue / Failed / No captions filters. They belong to the Inbox.

## 5. Reading view

Same shell and container.

**Head row** (one line, wraps):
- Left: back link "‹ Today" / channel avatar 22px + channel name (link to channel) · type · date · duration.
- Right: `Copy Markdown`, `YouTube` (secondary buttons, height 36), `…` menu containing **Resummarize** and **Delete**.

**Title:** `clamp(28px, 3.2vw, 42px)`, max-width 920, line-height 1.08.

**Body** starts under a 2px ink rule. Two columns (gap 40px 64px): article `flex: 999 1 540px; max-width: 740px`, rail `flex: 1 1 280px; max-width: 360px`.

**Article, top to bottom:**
1. **Length control:** segmented Short / Medium / Long + mono read time.
2. **In short:** mono uppercase label in accent; paragraph serif 24/1.42. Two to three sentences.
3. **Key points:** heading 20px. Three to five rows separated by hairlines. Each row: bold claim (Inter 600) + one supporting sentence, timestamp button on the right.
4. **Chapter by chapter:** per chapter a mono two-digit number in accent (01, 02 …), title 19px with a small timestamp button beside it, then the chapter summary in serif 18/1.65. Full text, never truncated.
5. **Footer:** hairline, then mono 12px generation info ("claude-sonnet-5-5 · 3.0k in / 1.5k out · Nov 29, 07:28") and a `Resummarize` button.

**Rail, top to bottom:**
1. **Player entry:** the thumbnail itself (16:9, radius 12) with a 52px accent play button and duration badge. Caption: "Plays here with the transcript following along." Replaces the separate "Watch" card and the "Watch" tab.
2. **Chapters:** jump list on a 1px rail; each row mono timestamp + short chapter title. Current chapter: 2px accent marker on the rail, 600 weight. Replaces the "Chapters" card and tab.
3. **Topics:** max. three chips.
4. **Related in your library:** up to three items, each with the reason ("shares 'harness'").

Making the rail `position: sticky` on wide screens is reasonable; the mock does not do it.

## 6. Components

**Segmented control** — track `--fill`, padding 3, radius 10. Segment height 36, padding 0 14, radius 8. Active: ink background, white, 600. Inactive: transparent, `#4A4843`, 500. Use `aria-pressed`.

**Timestamp button** — background `--fill`, ink text, mono 12, radius 6. Height 32 with accent play glyph (key points) or 26 without (beside chapter titles). `aria-label="Jump to 1:30"`. The 26px variant is below a comfortable touch size; on touch devices give it at least 40px hit area.

**Topic chip** — `--fill` background, ink text, radius 6. 13px with padding 5/10 on the reader, 12px with 3/8 on the lead card. It is a link to the filtered library.

**Buttons** — Primary: ink background, white, 600, height 40, radius 10 (Add). Secondary: white background, 1px `--line-strong`, ink, 500, height 36, radius 8. Icon-only buttons need `aria-label`.

**Section label** — mono 12, 600, uppercase, tracking 0.08em; muted by default, accent for "In short" and the Today date.

**Count badge** — accent background, white 12px 600, pill, padding 1/7.

**Icons** — inline stroke SVG, 1.8–2.4 stroke width, `currentColor`. No emoji.

## 7. Behaviour

- **Length control** (reader): `Short` shows In short + Key points. `Medium` adds the chapters. `Long` adds further paragraphs per chapter. Read time updates. In the mock this only toggles prepared text. In the app there are two options: (a) generate all three depths once and switch client-side, or (b) map it to the existing summary length and trigger a resummarize. (a) is what the design assumes; (b) makes the control slow and should then show progress.
- **Timestamps:** click opens the player at that time. On the reader this can start the in-page player in the rail.
- **Chapter list:** click scrolls the article to the chapter; the current marker follows scroll position.
- **Read state:** opening a summary marks it read; the unread dot disappears. Whether a manual "mark unread" is needed is open.
- **Add:** after submitting a URL the item appears in the Inbox as "summarizing"; it enters Today when done.
- **Failed:** the "8 failed" link goes to the Inbox filtered to failed items.

## 8. Data the design needs

I do not know vimmary's data model; check each point against what the backend already produces.

| Field | Used for | Note |
|---|---|---|
| `in_short` (2–3 sentences) | Lead card, feed teaser, reader | The current first paragraph is longer and denser than this |
| `key_points[]` with `claim`, `detail`, `timestamp` | Reader | 3–5 items |
| `chapters[]` with `title`, `timestamp`, `summary` (+ `summary_long`) | Reader, chapter list | Titles must be short (2–5 words). The current chapter entries are full sentences and get truncated |
| `read_at` | Unread dot, "read/unread" in meta | |
| `topics[]` | Chips, filters | Cap display at 2–3 per item. The current set (838 topics for 544 items, with overlapping ones like "ai tools" / "artificial intelligence") needs consolidation for the topic list to be useful |
| `related[]` with `reason` | Reader rail | Optional; can ship later |
| `read_time` per depth | Length control, lead card | Derive from word count |

The summary prompt therefore needs to return structured output (in short, key points, chapters with timestamps) instead of one prose block. That is the largest implementation item, larger than the CSS.

## 9. Responsive

Both screens are fluid: flex-wrap columns, no fixed pixel widths on containers.

- Header wraps: nav under the wordmark, search full width.
- Below roughly 900px the rails drop below the main column. On the reader, consider moving the player entry above the article on small screens.
- Feed rows on phones: thumbnail 112×63 or stacked above the text.
- Title clamps down to 28px.

A dedicated phone layout was not drawn for Direction 2.

## 10. Accessibility

- Real `<button>` and `<a href>` elements; whole feed rows are single links.
- Thumbnail placeholders carry `role="img"` + `aria-label`; use `alt` text with the video title on real images.
- Colour pairs in section 2 pass 4.5:1. The current app's white-on-light-terracotta button and same-coloured "waiting"/"failed" text do not carry over.
- Failed vs. inbox is distinguished by icon and wording, not colour alone.
- Visible focus styles are not drawn; add a 2px ink or accent outline with 2px offset.

## 11. Not designed

- Inbox (triage, queue, failed, no captions)
- Library and Search in Direction 2 styling. The first row on the canvas shows structure for both (filters, passage-level search hits with timestamps, term card) in the older look; restyle with these tokens.
- Channels page, Stats, Settings, the overflow menu, the Add popover
- Podcast reading view (same layout; square cover instead of 16:9, "Listen" instead of YouTube)
- Player with following transcript
- Dark mode
- Empty, loading and error states

## 12. Placeholders in the mocks

- Timestamps in the Grok-Bot example are invented.
- Two chapter texts end in "[chapter text continues]" because the source screenshot truncated them.
- Feed items below the lead are invented; channel and topic counts come from the app screenshot.
- Thumbnails are dark blocks; "Related" titles are bracketed placeholders.

## 13. Suggested order

1. Tokens and fonts; restyle the shell (header, nav, buttons). Low risk, visible at once.
2. Reading view layout with existing data: head row, smaller title, rail with player entry and chapter list, actions into the menu, metadata into the footer.
3. Structured summary output (section 8), then In short, Key points and full chapter texts.
4. Today: page head, lead item, day groups, feed rows, filter rail.
5. Length control, read state, related.
