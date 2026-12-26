# vimmary — video and podcast summary service

A Go service that turns bookmarked YouTube videos and podcast episodes already
transcribed by cast2md into searchable LLM summaries (Postgres + pgvector; web
UI, MCP endpoint, Atom feeds). It is not a transcription service: livestreams,
Shorts and playlists are out of scope, and it never downloads podcast audio.

`scripts/setup`, `scripts/test`, `scripts/lint` and `scripts/e2e` are the
checks; CI, the hooks in `.claude/settings.json` and sessions call only these.
Run `scripts/lint` and `scripts/test` before committing, `scripts/e2e` as well
for a change to startup, config, migrations, the Dockerfile or `web/`. Where
`docker build` fails (a cloud session), `E2E_NATIVE=1 scripts/e2e` runs it
without the image and without the upgrade test.

## Gotchas

Build and deploy
- `web/dist/` is generated and embedded (`//go:embed`); `go build` fails on a
  fresh checkout. Build the frontend or `mkdir -p web/dist && touch
  web/dist/.gitkeep`.
- `docker-compose.yml` is the development stack: it builds the working tree,
  and its database on port 5434 is what the storage tests use without
  `TEST_DATABASE_URL`. `compose.example.yml` is the public one (`ghcr.io`,
  from `release.yml`). Neither follows the other.
- A merge to `main` deploys to smokey through `deploy.yml` and
  `pipeline-deploy` (homelab), which waits up to 120 s for
  `http://127.0.0.1:8080/version` inside the container to report the full
  commit SHA: the image is built with `VERSION=<sha>`, a tag with
  `VERSION=<tag>`.
- Migrations run through `vimmary.Migrate` and `auth.Migrate`, both on
  meltkit's `db.Migrate`, not `db.RunMigrations`: a database above the
  build's last migration is left alone, which is what lets the previous image
  start after a rollback. `db.RunMigrations` refuses such a database and the
  process exits before the listener. An image older than 2026-11-29 does not
  start on a schema that has gained a migration since; one built with meltkit
  before v0.5.0 does not start on a newer auth schema.
- **No network call before the HTTP listener, except tsnet.** `run()` in
  `cmd/vimmary/main.go` is the init order, and every `defer` stays in `run`.
  A secret fetched over the tailnet at startup once left the container up with
  no listener for hours.
- The health endpoint is a loopback listener opened as the last startup step:
  the real listener is on the tsnet netstack, which nothing in the container
  can dial. The `HEALTHCHECK` lives in the `Dockerfile`, not in a compose file.
- setec holds the database password, but Ansible renders it into `.env`;
  vimmary never talks to setec although the package is linked through meltkit.
- `meltkit` is a separate repo: a change there is a release there plus a bump
  here.

Code rules
- Business logic lives in `internal/service/` and is called from both MCP and
  REST handlers. A behaviour in only one transport is a bug.
- Outside `internal/storage`: `storage.ErrNotFound` with `errors.Is`, never
  `pgx.ErrNoRows`; only that package imports `jackc/pgx`.
- A storage dependency that needs testing gets a narrow seam
  (`settingsSource`, `summarizerFactory`, `searchSource`), not one interface
  over `storage.DB`.
- `PodcastSource` must be a nil interface, not a nil `*cast2md.Client`: a
  typed nil turns "podcasts disabled" into a nil dereference.
- The PDF export (`internal/pdf`, `GET /api/v1/videos/{id}/summaries/{depth}/pdf`)
  is REST-only on purpose: an MCP client reads the same depth through
  `get_summary`. It never writes a missing depth. Its fonts are static cuts of
  the UI's faces, because fpdf reads neither variable fonts nor WOFF2.
- A Claude answer is its text blocks, not `content[0]` (a `thinking` block
  comes first). `max_tokens` depends on the level, with headroom for thinking;
  a truncated JSON response is an error, never stored as text.

Data model
- **`videos` holds YouTube and podcast rows; a source-blind query is a bug.**
  Podcast rows carry NULL in `youtube_id` (pass `nil`, not `""`). Queries that
  feed the YouTube pipeline carry `AND source = 'youtube'`.
- `GET /api/v1/videos`, MCP `list_recent` and `/feed/atom/{token}` default to
  videos only; changing a default changes what existing clients and feed
  subscriptions see.
- **Transcripts and summaries are shared across users' rows** for one
  `(source, external_id)`: `AdoptSharedContent` at ingest (SQL, because
  `embedding` has no struct field) and the `Update*` methods for derived
  fields address every such row. `UpdateVideoStatus` does not fan out.
- The summary prompt and model preference are service-wide but stored per
  user; Karakeep key, webhook token and feed token stay private.
- A summary exists per depth in `video_summaries`, keyed by content and level
  (`short`, `medium`, `deep`; clients say `long` for `deep`). `videos.summary`
  and `detail_level` hold the depth ingest or Resummarize wrote last, and
  lists, search, feeds and the embedding read only that. The length control
  (`EnsureSummary`) writes a missing depth beside it and never rewrites one.
  Where the column and its stored depth disagree, the column wins: that is a
  row from before the table, or one rewritten by an older image.
- `content` is NULL for a prose summary: an old row, or a custom prompt still
  in the `{"text": ...}` format. The short depth has no custom prompt
  (`user_prompts` allows `medium` and `deep` only).
- A conversation's summary also carries `people`, `disagreements` and typed
  `references` (podcast prompts only). A disagreement is kept only with its
  question and two sides. A reference stored as a plain string still reads.
- Timestamps in a summary come from the time markers the prompt gets with
  `transcript_segments`; a podcast or Voxtral transcript has none, and the
  model is told to answer null rather than invent one.
- `seed_fixtures: true` writes `internal/storage/fixtures/preview.json` for
  user 1 when `videos` is empty. The preview and e2e run with it, without
  `auth:` and without Tailscale.
- Every embedding carries its model (`videos.embedding_model`); a changed
  `embedding.provider` removes rows from semantic search until
  `reembedStale` has redone them.
- API keys live in the database in plain text and are read when used, so a key
  entered in Settings works without a restart. There is deliberately no
  startup check for a key. The Mistral key also feeds the transcriber and the
  embedder. With `aperture.base_url` set, Claude needs no key.
- List rows carry `in_short`, `chapter_count` and `read_minutes` of the
  row's own summary (`ListRecentRows`); a stored depth whose text differs
  from `videos.summary` is ignored there as in the reading view.
- A followed channel and its library rows are joined by channel name only
  (`library_count`, `FollowLibraryChannel`); a renamed channel splits.
- `videos.read_at` is per row, set once by the reading view and never
  cleared. The migration marked everything then completed as read; no
  content fan-out touches it.
- Related rows (`ListRelated`) share a topic and span both sources on
  purpose; the reason shown is the rarest shared topic.
- `stats.summary_tokens` is the cost of the summaries now stored (each row's
  own plus the other stored depths), not a spend history: a summary that
  Resummarize replaced is not counted.
- Admin is `users.is_admin`; non-admins get 404 on admin routes. Without an
  `auth:` block an instance with no admin falls back to the primary user
  (`storage.GetPrimaryUser`) and records it; with one, only the flag counts.
  Tagged tailnet nodes still resolve to the primary user through WhoIs.
- With an `auth:` block, a request without a bearer token or session falls
  back to WhoIs only while tsnet runs; off the tailnet meltkit's identity
  middleware is DevIdentity (user 1). User 1 (`local`) is what MCP stdio mode
  acts as and cannot be deleted.
- Personal access tokens (`vimmary_pat_…`) exist only with `auth:`. `/mcp`
  takes scope `mcp`, the REST group scope `api`; a session satisfies `api`
  only, so a browser cookie on `/mcp` gets 401 off the tailnet. A bearer
  request never reaches the WhoIs fallback. Without `auth:`, `/mcp` is
  meltkit's WhoIs mount, unchanged.
- The bearer path does not ask the resolver: disabling a user revokes their
  tokens, and `refuseDisabledToken` refuses any that survived. Token requests
  carry an empty `UserInfo`; login and name come from the user table. Machine
  clients' tokens belong to the admin user (`vimmary auth create-token`).
- The Atom feed route is outside the Tailscale auth middleware; the token in
  the path is the only access control, and an invalid one answers 404.

External services
- The YouTube channel feed answers 404 for a live channel in about half of all
  requests; `FetchChannelFeed` retries (404, 5xx, no response). Only a 404 on
  every attempt over several cycles means a wrong or deleted channel.
- `channel_subscriptions.feed_misses` counts poll cycles in a row that ended
  in 404 on every attempt; a success resets it, any other failure leaves it.
  The UI says "feed not found" only from `ChannelFeedMissThreshold` (6, three
  hours). `last_polled_at` is the last attempt, `last_success_at` the last
  poll that read the feed.
- The InnerTube spacing is adaptive (10–45 s with queue depth); a bulk import
  that looks stalled is usually that. Two queues, two workers, so a long
  podcast does not block YouTube jobs.
- The Shorts probe is fail-open on first sight; `probeUnprobedInboxItems`
  revisits rows with `shorts_checked_at` NULL.
- YouTube thumbnails are derived from the video ID (`hqdefault`), podcast
  thumbnails come from the feed.
- Karakeep writeback waits 30 s so Karakeep's crawler finishes first, and adds
  the `video-summarized` tag with a POST so AI tags survive.
- The cast2md watermark is opaque text taken from cast2md's response, never
  from vimmary's clock or through Go time parsing.
- A new podcast subscription starts uninitialized: the first poll (run inside
  the PUT, best effort) reads `initial_backfill` episodes and adopts the newest
  as watermark. Backfill and summarize-all never move the watermark.
- `Transcribe all` (`Client.ProcessFeed`) is the only call that makes cast2md
  do work; its results arrive through the ordinary poll, so only for a
  subscribed feed.

Frontend
- `web/src/vimmary.css` is vimmary's own system stylesheet (Direction 2,
  `design/direction-2/`, amended by the 2026-11-29 decision), edited here.
  A view's own rules live in a stylesheet next to its page
  (`pages/reader.css`), imported by the page. Every colour is a token, which
  is what carries the dark theme. Fonts are self-hosted.
- `Layout`'s `<main>` is a flex column: a self-centring block directly under it
  needs `width: 100%`, or it shrinks to its content.
- The reading view (`pages/ReaderPage.tsx`) shows the row's own depth unless
  `?depth=` names another stored one. It never blanks: a depth being written
  leaves the current one on screen, and only a stored depth is switched to.
  Opening a finished summary posts `/read`; MCP `get_video` deliberately does
  not mark anything read.
- A summary's `format` is `structured` or `prose`. Prose (rows from before
  the structured format, custom prompts in the older one) renders as markdown
  with key points and action items from `metadata`. Nothing converts it by
  itself: the reader offers "Rewrite" (the ordinary Resummarize) above it,
  or points at the prompt where a custom one would answer in prose again
  (`keepsProse`).
- The player (`components/RailPlayer.tsx`) lives in the reader's rail and is
  part of the URL (`?watch=1&t=`). Its transcript pane scrolls itself, never
  the page (`reveal`), follows playback, and holds for 3 s after a manual
  scroll. On a phone the rail's parts are `display: contents` so the video
  can stick under the header (`--nav-h`) across the whole page.
- The browser tests replace YouTube's IFrame API with a stub
  (`stubYouTube` in `e2e/tests/player.spec.ts`): the instance under test has
  no route to YouTube and the fixture IDs are not videos.
- `/` is Today: finished summaries of both sources (`source=all`, asked for
  by name), the newest as lead on the unfiltered feed. `FeedRow`, `FeedLead` and
  `DayLabel` (`components/FeedRow.tsx`, the Feed section of `vimmary.css`)
  are shared with the Library. The share target redirects to `/`; Today shows
  its toast and strips the parameter.
- `/library` lists finished summaries of both sources and names `source=` in
  every request; its filters live in the URL, and links to it are built by
  `libraryPath` (`web/src/library.ts`). `/podcasts` is the shows view; an old
  `/podcasts?channel=` link is sent on to the Library.
- Search is `/search?q=`. The server ranks first and reads text second:
  passages are extracted only for the page of results returned
  (`internal/service/passages.go`), and only when `passages` is asked for.
  The term card's figures count occurrences in the stored text; a failing
  statistics query costs the card, not the results.
- The Inbox has four views in `?view=`: New (inbox items), and Summarizing,
  Failed and No captions, which list `videos` with `source=all` — a status
  view without it drops podcast rows. Retry all and Voxtral are video-only by
  design.
- A toast is a confirmation (`show`, closes after 6 s) or an error
  (`show.error`, stays until dismissed). One at a time.
- A URL pasted outside a text field opens the Add popover filled in; it never
  submits by itself.
- Each Settings section owns its queries and error state; the page holds none.
  Settings is one page: its nav is read from the rendered
  `section[data-nav-title]` elements, so a section registers by rendering
  `Section` with an `id`, and `?tab=<id>` or `#<id>` lands on it.
- The app icon's mark must stay lighter than its field, or the iOS dark and
  tinted variants collapse to an empty square (`npm run icons`).

Decisions and incidents cited by date are in `archive/`.

## Git

GitHub `meltforce/vimmary` is canonical. Work on a `claude/*` branch (Codex:
`codex/*`), open a PR from the template and enable auto-merge (squash) when
opening it; it merges once `test`, `lint`, `e2e` and `review` are green, and a
merge deploys to production without a further step. No push to `main`. Stage
paths explicitly, never `git add -A` — parallel sessions share this checkout.
A PR behind `main` does not merge, auto-merge included: merge `main` into the
branch. `lint` then reports a migration number that was taken meanwhile.

Every push to a `claude/*` or `codex/*` branch is deployed to the preview
(https://knox.coydog-fence.ts.net:8091/, tailnet only, fixture data); the
result is a comment on the PR and in `gh run list --workflow preview.yml`.
There is one preview for all branches, and every deploy recreates its database.
Once the preview of a push is live, write its URL into the chat with what to
look at there, and remind the owner to check it before the PR merges: they
do not open it on their own.

The production compose file and `config.yaml` live in the homelab repo. A PR
that needs a new variable, config key or volume names it in the PR text;
without it the health check fails and the deploy rolls back. A rollback
(`gh workflow run deploy.yml -f sha=<earlier main sha>`) resets only the
image, so the previous image has to start on the new schema.

## Handoffs

A cloud session that cannot finish a task itself (it needs the tailnet, the
homelab repo or production) proposes a handoff to the owner: an issue in the
private repo `meltforce/handoffs`, whose `AGENTS.md` holds the protocol. This
repo is public, so the content goes into no issue, PR or commit here. In Claude
Code, attach that repo only after the work is verified and pushed: a second
repo stops the hooks and permission rules in `.claude/settings.json` from
loading.

## Documents

Do not write documentation that restates the code. Reasoning goes into the
commit message, or into a comment next to the code when a later reader would
otherwise undo the change. Everything written into the repo is English.
