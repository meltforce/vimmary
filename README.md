# vimmary

Summaries of YouTube videos and podcast episodes. vimmary fetches the transcript
of a video from YouTube (captions through InnerTube, or Voxtral speech
recognition where a video has none) and of a podcast episode from
[cast2md](https://github.com/meltforce/cast2md), has Claude or Mistral write a
structured summary, and stores both in Postgres + pgvector for keyword and
semantic search. Videos arrive from [Karakeep](https://karakeep.app) bookmarks,
followed YouTube channels or a pasted URL; episodes from cast2md feed
subscriptions.

![Today: the newest summaries of videos and podcasts](docs/screenshots/today.png)

| Reading view of a video | Reading view of a podcast episode |
|---|---|
| ![Summary with key points, chapters and the player](docs/screenshots/reader.png) | ![Episode summary with the people in the conversation](docs/screenshots/podcast.png) |

<p align="center"><img src="docs/screenshots/phone-today.png" alt="Today on a phone, dark theme" width="300"></p>

The screenshots show the fixture data (`seed_fixtures: true`) with placeholder
thumbnails.

## Features

- **Today and Library** — the finished summaries of both sources; the Library filters by source, read state, date, language, channel and topic
- **Reading view** — key points, chapters with timestamps, the player with the transcript following playback, related items, copy as Markdown
- **Three depths** — short, medium and long; one is written at ingest, the others on first request and kept
- **Podcast summaries** — with the people in the conversation, disagreements and references
- **Search** — keyword and semantic (Reciprocal Rank Fusion) over summaries and transcripts, with the matching passages
- **Input** — Karakeep webhook with the summary written back as a note, an Inbox of new uploads from followed channels (Shorts filtered out), a pasted URL, `/submit?url=` for share sheets and bookmarklets, cast2md feed subscriptions with backfill
- **Output** — web UI (light and dark, phone layout), MCP server, three Atom feeds per user (videos, podcasts, both), REST API
- **Users** — per-user libraries; identity from Tailscale, or password and OIDC login

vimmary is sized for personal use, roughly ten videos a day. Livestreams,
Shorts and playlists are not supported. Podcast audio is never downloaded:
cast2md transcribes, vimmary reads the finished transcript.

## Architecture

| Component   | Technology |
|-------------|------------|
| Backend     | Go, chi; [meltkit](https://github.com/meltforce/meltkit) for db, config, auth and MCP |
| Database    | PostgreSQL 16 + pgvector |
| Summaries   | Claude (default `claude-sonnet-5-5`), directly or through a Tailscale Aperture gateway, or Mistral (default `mistral-large-latest`) |
| Embeddings  | Mistral `mistral-embed` (default), or OpenAI `text-embedding-3-large` at 1024 dimensions through Aperture |
| Transcripts | YouTube InnerTube captions; Mistral Voxtral on audio from yt-dlp where captions are missing; cast2md for podcasts |
| MCP         | mcp-go, streamable HTTP and stdio |
| Frontend    | React + Vite, embedded in the Go binary |

## Quick start

You need Docker and API keys: a **Mistral key** for embeddings and for videos
without captions (not needed for embeddings through Aperture), and an
**Anthropic key** for Claude summaries (not needed through Aperture) or the
Mistral key for Mistral summaries.

```bash
mkdir vimmary && cd vimmary
curl -LO https://raw.githubusercontent.com/meltforce/vimmary/main/compose.example.yml
echo "POSTGRES_PASSWORD=vimmary" > .env   # must match secrets.postgres_password
```

`config.yaml`:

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
tailscale:
  enabled: false        # tsnet is on by default and waits for a Tailscale login
summary:
  provider: "claude"    # or "mistral"; the choice in Settings wins
secrets:
  postgres_password: "vimmary"   # or VIMMARY_POSTGRES_PASSWORD
```

```bash
docker compose -f compose.example.yml up -d
```

Open `http://localhost:8080` and enter the keys under **Settings → LLM
providers**. Keys live in the database and work without a restart.
`config.example.yaml` lists every key with its default; `VIMMARY_*` environment
variables override server, database, Tailscale and the two secrets.

This setup has **no access control**: every request is the built-in admin user
`local`. Anything reachable beyond `localhost` needs Tailscale or a login.

### Summary models

**Settings → LLM providers** (admin) holds the keys and selects the provider;
**Settings → Summaries** selects the model from the list each provider's API
reports. Without a selection, `summary.claude_model` / `summary.mistral_model`
apply, and without those the defaults above. With `aperture.base_url` set,
Claude and its model list go through the gateway and need no key;
`embedding.provider: openai` requires Aperture too. A changed embedding
provider re-embeds the library in the background.

## Access and login

| Tailscale (`tailscale.enabled`) | `auth:` block | Who is the user |
|---|---|---|
| on (default) | — | The calling device's Tailscale login; nothing to sign in to. |
| on | yes | A session or a personal access token; otherwise the Tailscale login. |
| off | yes | A session or a personal access token; otherwise 401 and `/login`. |
| off | — | Always user `local`. Local use only. |

With Tailscale on, vimmary listens only on the tailnet, with TLS from Tailscale.
Without it, it serves plain HTTP; put a TLS proxy in front.

```yaml
auth:
  base_url: "https://vimmary.example.com"
  methods: [password, oidc]          # either or both
  initial_admin: "you@example.com"   # OIDC: this login becomes admin
  oidc:
    issuer: "https://idp.example.com"
    client_id: "vimmary"
    client_secret: ""                # or VIMMARY_OIDC_CLIENT_SECRET
```

The OIDC redirect URI is `<base_url>/auth/oidc/callback`. A first password
admin is created with
`docker compose -f compose.example.yml exec app ./vimmary --config /data/config.yaml auth create-user --admin <name>`;
further users, the account policy for new OIDC logins, sessions and personal
access tokens are managed in Settings.

## Integrations

**Karakeep.** Under **Settings → Karakeep** enter the Karakeep API key, then
create webhooks for `created` and `deleted` in Karakeep with the URL and bearer
token shown there. The webhook authenticates with that token only. If Karakeep
runs in Docker and vimmary on a tailnet, Karakeep needs
`CRAWLER_ALLOWED_INTERNAL_HOSTNAMES=.your-tailnet.ts.net`.

**Podcasts.** Set `cast2md.enabled: true` and `cast2md.base_url`, restart, and
tick feeds under **Settings → Podcasts**. vimmary polls cast2md over the
tailnet. Subscribing summarizes the 3 newest transcribed episodes and follows
the feed from there. Per feed there is also backfill, summarize all, and
"transcribe all", which asks cast2md to download and transcribe the rest of a
feed. With `vimmary_url` set in cast2md, its episode pages link to vimmary.

**Share sheet.** `GET /submit?url=<YouTube URL>` queues a video for the
signed-in user and redirects to Today. It works as an iOS Shortcut or a
bookmarklet.

**Atom feeds.** **Settings → Feed** shows the URLs:
`/feed/atom/<token>` (videos), `/feed/atom/<token>/podcasts` and
`/feed/atom/<token>/all`, 50 entries by default (`?limit=` up to 200). The token
in the URL is the only authentication.

**MCP.** The server is at `/mcp`; `--mcp` runs it over stdio as user `local`.
With an `auth:` block, `/mcp` takes a personal access token with scope `mcp`
(`vimmary auth create-token --user <login> --name <name> --scope mcp`).

| Tool            | Does |
|-----------------|------|
| `search_videos` | Hybrid search over both sources |
| `get_video`     | One item with summary, transcript and metadata |
| `list_recent`   | Recent items, videos unless `source` says otherwise |
| `get_summary`   | One depth; `generate` writes a missing one |
| `resummarize`   | Rewrites the summary at one depth |
| `stats`         | Aggregate statistics, optionally per source |

The REST API, `list_recent` and the first feed URL default to videos only, so
existing clients do not change when podcasts are added.

## Development

```bash
docker compose up db                              # Postgres + pgvector on 5434
go run ./cmd/vimmary --config config.yaml         # needs web/dist, see below
cd web && npm install && npm run dev              # frontend with hot reload
```

`web/dist` is embedded into the binary; build the frontend once
(`cd web && npm run build`) before `go build`.

| Command | Checks |
|---|---|
| `scripts/setup` | installs Go tools, Node and npm dependencies |
| `scripts/test` | Go tests with the race detector against Postgres + pgvector, frontend tests |
| `scripts/lint` | gofmt, vet, golangci-lint, govulncheck, migration rules, frontend type check and build |
| `scripts/e2e` | the built image with fixture data, Playwright tests, upgrade from `main` and back |

CI runs `test`, `lint`, `e2e` and `review` (Claude, rules in `REVIEW.md`) on
every pull request. A tag `v*` publishes `ghcr.io/meltforce/vimmary` and a
GitHub release.
