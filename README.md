# vimmary

Summary service for YouTube videos and podcast episodes. vimmary fetches the
transcript of a video from YouTube (InnerTube captions, or Voxtral speech
recognition where a video has none) and of a podcast episode from
[cast2md](https://github.com/meltforce/cast2md), has Claude or Mistral write a
structured summary, and stores both in Postgres + pgvector for keyword and
semantic search. Videos arrive from [Karakeep](https://karakeep.app) bookmarks,
from followed YouTube channels, or as a pasted URL; podcast episodes from
per-feed subscriptions or a deep link from cast2md.

![Today: the newest summaries of videos and podcasts](docs/screenshots/today.png)

| Reading view of a video | Reading view of a podcast episode |
|---|---|
| ![Summary with key points, chapters and the player](docs/screenshots/reader.png) | ![Episode summary with the people in the conversation](docs/screenshots/podcast.png) |

<p align="center"><img src="docs/screenshots/phone-today.png" alt="Today on a phone, dark theme" width="300"></p>

The screenshots show the fixture data (`seed_fixtures: true`) with neutral
placeholder thumbnails.

## How it works

```
Karakeep ── webhook ───────┐
Web UI, /submit ───────────┤                                ┌─▶ Postgres + pgvector ─▶ web UI, search, MCP, Atom feeds
Channel inbox ─────────────┼─▶ transcript ─▶ LLM summary ───┤
cast2md ── poll, deep link ┘   InnerTube captions,          └─▶ Karakeep note (videos from Karakeep)
                               Voxtral, cast2md
```

1. A video is bookmarked in Karakeep (webhook), pasted into the web UI or sent to `/submit`, or picked from the inbox of a followed channel; a podcast episode is picked up by the cast2md poller or sent over from cast2md's episode page
2. vimmary fetches the transcript: YouTube's captions through InnerTube, Voxtral on the extracted audio where a video has no captions, the finished transcript from cast2md for an episode
3. Claude or Mistral writes a structured summary with a prompt written for the source
4. The summary is stored with an embedding for semantic search
5. The summary of a Karakeep bookmark is written back to Karakeep

The REST API (`GET /api/v1/videos`), MCP `list_recent` and the original Atom
feed URL default to videos only, so existing clients and feed subscriptions do
not change when podcasts are added. The web UI shows both sources.

## Features

**Reading**
- **Today** — the newest finished summaries of both sources, by day, with the channels and topics of the feed
- **Library** — every summary, filtered by source, read state, date added, language, channel and topic; the filters live in the URL
- **Reading view** — the summary with key points, chapters and timestamps, the video player in the side rail with the transcript following playback, related items and a copy-as-Markdown button
- **Three depths** — short, medium and long. One is written at ingest (`summary.default_level`); the others are written when first asked for, in the web UI or over MCP, and kept
- **Podcast summaries** — the people in the conversation, disagreements with both sides, and typed references
- **Search** — keyword and semantic search combined with Reciprocal Rank Fusion over summaries and transcripts of both sources, with the matching passages and the term's figures in the library
- **Read state** — a summary opened in the reading view counts as read
- **Light and dark theme**, phone layout with the player pinned under the header

**Input**
- **Karakeep** — a bookmark arrives through the webhook; the summary is written back as a note with the `video-summarized` tag (existing AI tags stay), a deleted bookmark removes the video. Existing bookmarks are imported in bulk from Settings
- **Followed channels** — new uploads of a followed YouTube channel land in the Inbox, where they are summarized or dismissed; Shorts are filtered out. Channels are followed by URL, handle or a Google Takeout `subscriptions.csv`
- **Paste or share** — a YouTube URL pasted anywhere in the web UI opens the Add form; `/submit?url=` serves a share sheet, a Shortcut or a bookmarklet
- **Podcasts** — subscribe to cast2md feeds per user; every episode transcribed from then on is summarized. Subscribing summarizes the 3 newest episodes by default; per feed you can pull the last N, summarize the whole back catalogue, or ask cast2md to transcribe the rest of the feed

**Processing**
- **Two queues, two workers** — a long podcast does not hold up YouTube jobs
- **Adaptive rate limiting** — the delay between YouTube requests scales with queue depth (10–45 s) to avoid 429s during bulk imports
- **Auto-retry** — failed transcript fetches are retried after 2, 5 and 10 minutes
- **Retry all** — the Inbox's Failed view sends every failed video through again

**Access**
- **MCP server** — 6 tools for searching and reading summaries of both kinds
- **Atom feeds** — three per user (videos, podcasts, both), each authenticated by a per-user feed token
- **Tailscale identity** — on a tailnet (tsnet), the calling device's Tailscale login is the account; no password
- **Login** (optional `auth:` block) — sessions with local passwords, an OIDC provider, or both; works without Tailscale. User management, account policy and personal access tokens in Settings
- **Multi-user** — per-user libraries; a video or episode several users have shares its transcript and summaries

## Scope

vimmary targets classic YouTube videos — talks, tutorials, conference recordings
— and podcast episodes that cast2md has already transcribed. Livestreams, Shorts
and playlists are deliberately not supported: their transcripts are either absent
or too unstructured for a useful summary.

vimmary does not download or transcribe audio for podcasts. That is cast2md's
job; vimmary reads the finished transcript over the tailnet. Audio is extracted
only for a YouTube video without captions, for Voxtral.

It is sized for personal use, roughly ten videos per day at the upper end. That
assumption shows up in a few places on purpose — the feed serves 50 entries
without paging, there is no conditional GET, and each source has a single
worker. Summaries are primarily English with occasional German.

## Architecture

| Component    | Technology                            |
|-------------|---------------------------------------|
| Backend     | Go, chi router                        |
| Database    | PostgreSQL 16 + pgvector              |
| Summaries   | Claude (`claude-sonnet-5-5` unless another is chosen), directly or through a Tailscale Aperture gateway, or Mistral (`mistral-large-latest`) |
| Embeddings  | Mistral `mistral-embed` (default), or OpenAI `text-embedding-3-large` at 1024 dimensions through Aperture |
| Transcripts | YouTube InnerTube captions (native Go); Mistral Voxtral (`voxtral-mini-latest`) on audio from yt-dlp where captions are missing; cast2md for podcasts |
| Auth        | Tailscale tsnet; optional login via meltkit `pkg/auth` |
| Secrets     | LLM API keys in the database (Settings → LLM providers); DB password and OIDC client secret from the environment or `config.yaml` |
| Search      | Hybrid: keyword + semantic with RRF   |
| MCP         | mcp-go, streamable HTTP + stdio transports |
| Frontend    | React + Vite (embedded in Go binary)  |

## Summary models

The provider and the model are chosen in the web UI and apply to the whole
instance:

- **Settings → LLM providers** (admin) holds the Mistral and Anthropic keys and
  selects the summary provider; only a provider with a key is offered. A key
  works as soon as it is saved, without a restart.
- **Settings → Summaries** lists the models each configured provider reports
  through its API and selects one. Without a selection vimmary uses
  `summary.claude_model` / `summary.mistral_model` from `config.yaml`, and
  without those `claude-sonnet-5-5` and `mistral-large-latest`.
- `summary.provider` in `config.yaml` is the provider an instance starts with
  until one is selected in Settings.

The Mistral key serves three purposes: Mistral summaries, `mistral-embed`
embeddings, and Voxtral transcription of videos without captions. With
`aperture.base_url` set, Claude summaries and the Claude model list go through
the gateway, which authorizes by tailnet identity, so no Anthropic key is
needed. `embedding.provider: openai` requires Aperture as well. Changing the
embedding provider re-embeds the library in the background; until a row is
redone it is missing from semantic search.

## Quick start

### Prerequisites

- Docker and Docker Compose
- A **Mistral API key** ([console.mistral.ai](https://console.mistral.ai)) for embeddings and for videos without captions, unless embeddings run through Aperture (`embedding.provider: openai`)
- An **Anthropic API key** for Claude summaries, unless Claude runs through Aperture; or the Mistral key for Mistral summaries

The keys are not part of the configuration: they are entered in **Settings →
LLM providers** once vimmary runs, stored in the database and used without a
restart.

### 1. Create a project directory

```bash
mkdir vimmary && cd vimmary
```

### 2. Fetch the compose file

```bash
curl -LO https://raw.githubusercontent.com/meltforce/vimmary/main/compose.example.yml
```

It runs `ghcr.io/meltforce/vimmary:latest` alongside pgvector. (`docker-compose.yml`
in the repo is the *development* stack — it builds the working tree.)

### 3. Create `config.yaml`

```yaml
external_url: "http://localhost:8080"

server:
  host: "0.0.0.0"
  port: 8080

database:
  host: db
  port: 5432
  name: vimmary
  user: vimmary

# tsnet is on by default and would wait for a Tailscale login. This setup
# serves plain HTTP on server.port instead; see "Access and login".
tailscale:
  enabled: false

summary:
  provider: "claude"          # "claude" or "mistral"; until one is selected in Settings → LLM providers

# Optional, for a tailnet with a Tailscale Aperture gateway. Claude then needs
# no API key, and embedding.provider "openai" becomes available.
# aperture:
#   base_url: "http://ai.<tailnet>.ts.net"
# embedding:
#   provider: "openai"        # "mistral" (default) or "openai"; a change
#                             # re-embeds the library in the background

youtube:
  sub_langs: [en]             # caption preference after the spoken language

secrets:
  postgres_password: "vimmary"   # or VIMMARY_POSTGRES_PASSWORD
```

`config.example.yaml` in the repo lists every key with its default.

Host, port and database settings can be overridden from the environment:
`VIMMARY_SERVER_HOST`, `VIMMARY_SERVER_PORT`, `VIMMARY_DB_HOST`,
`VIMMARY_DB_PORT`, `VIMMARY_DB_NAME`, `VIMMARY_DB_USER`, `VIMMARY_DB_SSLMODE`,
`VIMMARY_TS_ENABLED`, `VIMMARY_TS_HOSTNAME`, `VIMMARY_TS_STATE_DIR`. The two
secrets read at startup, `postgres_password` and `oidc_client_secret`, come
from `VIMMARY_POSTGRES_PASSWORD` / `VIMMARY_OIDC_CLIENT_SECRET` first and from
`secrets:` in `config.yaml` otherwise.

### 4. Start

```bash
# Postgres reads its password from .env; it has to match secrets.postgres_password
echo "POSTGRES_PASSWORD=vimmary" > .env
docker compose -f compose.example.yml up -d
```

Open `http://localhost:8080`, enter the API keys under **Settings → LLM providers**, and
start adding videos. Migrations run automatically on startup.

This configuration has **no access control**: without Tailscale and without an
`auth:` block every request acts as the built-in user `local`, who is admin.
That is fine on `localhost`; the compose file publishes port 8080 on all
interfaces, so anything reachable beyond the machine needs a login (next
section) or Tailscale.

## Access and login

Who a request belongs to depends on two settings: whether vimmary runs as a
Tailscale node (`tailscale.enabled`, default `true`) and whether
`config.yaml` has an `auth:` block.

| Tailscale | `auth:` | Who is the user |
|---|---|---|
| on | — | The calling device's Tailscale login (WhoIs). Each tailnet user gets their own library; nothing to sign in to. |
| on | yes | A session (password or OIDC) or a personal access token; a tailnet request without either still falls back to WhoIs. |
| off | yes | A session or a personal access token. Anything else gets 401, and the web UI goes to `/login`. |
| off | — | Nobody is checked: every request is user `local` (user 1). Local development and single-user `localhost` only. |

With Tailscale on, vimmary listens only on the tailnet (`https://<hostname>.<tailnet>.ts.net`,
TLS from Tailscale); `server.port` is not opened. Without it, vimmary serves
plain HTTP on `server.host:server.port`; put a TLS-terminating reverse proxy in
front for anything but `localhost`.

### Password login

```yaml
auth:
  base_url: "https://vimmary.example.com"   # public origin; http only on localhost
  methods: [password]
  # session_ttl: 720h
  # trusted_proxies: ["10.0.0.0/8"]         # proxies whose X-Forwarded-For is read
```

The first admin is created on the command line; the password is prompted for,
or read from stdin:

```bash
docker compose -f compose.example.yml exec app ./vimmary --config /data/config.yaml auth create-user --admin <username>
```

Further users are created by an admin under **Settings → Users**.

### OIDC login

```yaml
auth:
  base_url: "https://vimmary.example.com"
  methods: [oidc]                 # or [oidc, password]
  initial_admin: "you@example.com"  # the email of the first admin
  oidc:
    issuer: "https://idp.example.com"
    client_id: "vimmary"
    client_secret: ""             # or VIMMARY_OIDC_CLIENT_SECRET
    display_name: "Single sign-on"
```

Register `<base_url>/auth/oidc/callback` as the redirect URI at the provider.
The first login of `initial_admin` creates the admin account. Whether a first
login of anyone else creates an account (optionally limited to email domains)
or needs an admin to create it first is the account policy under **Settings →
Users**. With OIDC as the only method, `/login` hands over to the provider
directly.

### Sessions and tokens

The nav carries a sign-out button whenever the browser has a session; Settings
→ Account lists the sessions of every browser, the linked logins and the
password. A request recognised through Tailscale has no session, so there is
nothing to sign out of.

Personal access tokens (`vimmary_pat_…`) exist only with an `auth:` block.
They carry a scope: `api` for the REST API under `/api/v1`, `mcp` for `/mcp`.
A token is created under Settings → Account or with `vimmary auth create-token`
(see [MCP configuration](#mcp-configuration)).

### Local development

```bash
# Start only the database
docker compose up db

# Run the backend (Go version from go.mod)
go run ./cmd/vimmary --config config.yaml

# Run the frontend with hot-reload (separate terminal)
cd web && npm install && npm run dev
```

## Setup Karakeep integration

1. Open vimmary's **Settings → Karakeep** page
2. Enter your **Karakeep API key** (from Karakeep Settings → API Keys)
3. Copy the generated **Webhook URL** and **Bearer Token**
4. In Karakeep Settings → Webhooks, create webhooks for `created` and `deleted` events
5. Karakeep must be able to reach the webhook URL. The URL authenticates with its bearer token, not with Tailscale or a login. If Karakeep runs in Docker and vimmary is on Tailscale, add `CRAWLER_ALLOWED_INTERNAL_HOSTNAMES=.your-tailnet.ts.net` to Karakeep's env to allow webhook delivery

## Submit a video without Karakeep

`GET /submit?url=<video URL>` queues a video for the signed-in user and
answers a redirect to Today, which confirms it in a toast. That makes it usable as a share-sheet target,
an iOS Shortcut, or a bookmarklet. It authenticates like the web UI: the
browser's session, or the device's Tailscale login on a tailnet. Without
either, it redirects to `/login` and comes back afterwards.

```
https://vimmary.<tailnet>.ts.net/submit?url=https://youtu.be/dQw4w9WgXcQ
```

Nothing is written back to Karakeep for a video submitted this way, because
there is no bookmark to write to.

The web UI's own form posts `{"url": "..."}` to `POST /api/v1/videos`, which is
the same path for a JSON client. It answers `202` with the `youtube_id` only,
because the row is inserted when the worker picks the job up;
`GET /api/v1/videos?youtube_id=<id>` returns that row once it exists, and its
`id` is the page `/video/<id>`.

## Setup podcast summaries

Podcast transcripts come from [cast2md](https://github.com/meltforce/cast2md).
vimmary polls it; cast2md never calls vimmary. Both services must be on the same
tailnet, because cast2md has no authentication and is reachable only there.

1. In vimmary's config, set `cast2md.enabled: true` and `cast2md.base_url` to the cast2md host
2. Restart vimmary. Its poller starts 30 seconds later and does nothing until a feed is subscribed
3. Open **Settings → Podcasts**, tick the feeds you want and pick a detail level per feed

Subscribing summarizes the feed's **3 newest** transcribed episodes and follows
along from there. That first poll runs when you tick the box, not at the next
tick, so the summaries are queued within seconds. The number is per feed —
`on subscribe: none` restores plain "from now on", where the first poll only
records a watermark. Either way the watermark ends up at the newest episode of
that first batch, so nothing is summarized twice. Switching a feed off keeps its
watermark, so switching it back on later fetches the gap through the ordinary
poll.

Three ways to reach older episodes, none of which moves the watermark:

| Action | Does |
|---|---|
| **Backfill** (last 5/10/25/50) | Summarizes that many of the newest transcribed episodes. |
| **Summarize all** | Summarizes every episode cast2md has a transcript for. Only model calls. |
| **Transcribe all** | Asks cast2md to download and transcribe the rest of the feed. They appear here as they finish, through the ordinary poll — but only if the feed is subscribed. |

**Summarize all** and **Transcribe all** each state their episode count and ask
before running. Transcribe all is the one action that makes cast2md do work
rather than just reading from it; on a large feed it can mean hundreds of
downloads and Whisper runs.

To summarize one episode without subscribing, set `vimmary_url` in cast2md's
settings. Completed episodes then carry a **Summarize in vimmary** button that
links to vimmary's `/podcasts/new?episode=<id>` page.

Podcasts have their own prompts, editable per level under **Settings →
Summaries** with the Videos/Podcasts switch. Editing one does not touch the
other.

## RSS feeds

vimmary provides Atom feeds of your summaries, including full summaries, key points, and action items. Each entry links back to the vimmary summary page and to the source — YouTube for videos, the cast2md episode page for podcasts.

There are three feeds behind one token:

| URL | Contents |
|---|---|
| `/feed/atom/<feed-token>` | Videos only. This is the original URL, so existing subscriptions are unaffected by podcast summaries appearing. |
| `/feed/atom/<feed-token>/podcasts` | Podcast episodes only. |
| `/feed/atom/<feed-token>/all` | Both. Every entry carries its type as its first `<category>`. |

An RSS reader cannot filter, which is why the split lives in the URL rather than in a query parameter.

1. Open vimmary's **Settings** page
2. Copy the URL of the feed you want from the **Feed** section (the token is generated automatically on first access)
3. Subscribe in your RSS reader
4. Optional: append `?limit=100` to fetch more than the default 50 entries (max 200)

Each user has their own feed token. The token is the only authentication — the feed URL needs neither Tailscale nor a login, so it works with any RSS reader.

## MCP configuration

The MCP server is always available at `/mcp` (streamable HTTP transport) and can also be started in stdio mode via `--mcp` flag for local use.

**HTTP (production):** Add vimmary as an MCP server in your client with its URL:

```json
{
  "mcpServers": {
    "vimmary": {
      "url": "https://<your-vimmary-host>/mcp"
    }
  }
}
```

Without an `auth:` block, `/mcp` identifies the caller by Tailscale like the
web UI. With one, it takes a personal access token with scope `mcp`
(`Authorization: Bearer vimmary_pat_…`); a browser session does not count, and
tailnet callers without a token are still identified by Tailscale while tsnet
runs. A token comes from Settings → Account or from the command line:

```bash
vimmary --config config.yaml auth create-token --user <login> --name tsmcp --scope mcp [--expires 90d]
```

A token with scope `api` is accepted by the REST API under `/api/v1`.

**Stdio (local development):**

```json
{
  "mcpServers": {
    "vimmary": {
      "command": "go",
      "args": ["run", "./cmd/vimmary", "--mcp", "--config", "config.yaml"]
    }
  }
}
```

Stdio mode has no authentication and acts as user 1 (`local`).

## Build

```bash
# Build binary
CGO_ENABLED=0 go build -o vimmary ./cmd/vimmary

# Build Docker image
docker buildx build --platform linux/amd64 -t vimmary:local .
```

## MCP tools

| Tool              | Description                                      |
|-------------------|--------------------------------------------------|
| `search_videos`   | Hybrid search (keyword + semantic, RRF)          |
| `get_video`       | Retrieve full video details by ID                |
| `list_recent`     | Browse recent videos with filters                |
| `get_summary`     | Read one depth; `generate` writes a missing one  |
| `resummarize`     | Rewrite the summary at one depth                 |
| `stats`           | Aggregate statistics, optionally per source      |

## Checks

| Command | What it checks |
|---|---|
| `scripts/setup` | installs the toolchain (Go, golangci-lint, govulncheck, Node, npm dependencies); runs at session start |
| `scripts/test` | Go tests with the race detector, the storage and service tests against Postgres + pgvector (`TEST_DATABASE_URL`, or `compose.test.yaml`), the frontend tests |
| `scripts/lint` | gofmt, go vet, golangci-lint, govulncheck, the migration rules (`scripts/check-migrations.sh`), the script tests, the frontend type check and build |
| `scripts/e2e` | the built image with pgvector and the fixture data: `/version` and the loopback `/healthz` report the SHA, the API and the frontend answer, the Playwright tests in `e2e/` pass; upgrade from the image of `main` and back |

CI runs `test`, `lint` and `e2e` on the head commit of every pull request,
and `review` (Claude, rules in `REVIEW.md`); all four are required checks.
A merge to `main` deploys to production without a further step; production
compose and `config.yaml` live in the homelab repo.

Every push to a `claude/**` branch is built and deployed to the preview host
(`preview.yml`, environment `preview`): https://knox.coydog-fence.ts.net:8091/,
tailnet only, fixture data (`seed_fixtures: true`). The newest push wins; the
PR gets a comment with the result.

A tag `v*` publishes `ghcr.io/meltforce/vimmary:<tag>` and `:latest` and a
GitHub release (`release.yml`).

## Related projects

- [meltkit](https://github.com/meltforce/meltkit) — shared Go library (db, config, secrets, middleware, MCP)
- [totalrecall](https://github.com/meltforce/totalrecall) — personal knowledge system (architectural blueprint)

