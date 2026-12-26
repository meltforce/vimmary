// Types matching Go structs

export interface VideoMetadata {
  topics?: string[];
  key_points?: string[];
  action_items?: string[];
}

export type ContentSource = "youtube" | "podcast";

export interface Video {
  id: string;
  user_id: number;
  karakeep_bookmark_id?: string;
  youtube_id: string;
  source: ContentSource;
  external_id: string;
  source_url?: string;
  source_feed_id?: string;
  thumbnail_url?: string;
  published_at?: string;
  title: string;
  channel: string;
  duration_seconds?: number;
  language?: string;
  transcript?: string;
  summary?: string;
  detail_level: string;
  summary_provider?: string;
  summary_model?: string;
  summary_input_tokens?: number;
  summary_output_tokens?: number;
  metadata: VideoMetadata;
  status: string;
  error_message?: string;
  created_at: string;
  updated_at: string;
  /** When this user opened the summary; absent while unread. */
  read_at?: string;
  /** List rows only: the two or three "in short" sentences of the row's own
   * summary where that is structured. A prose row has none; its teaser comes
   * from `summary`. */
  in_short?: string;
  /** List rows only: how many chapters the row's own summary has. */
  chapter_count?: number;
  /** List rows only: the read time of the row's own summary. */
  read_minutes?: number;
}

/** The three depths a summary is written at. The API also accepts the stored
 * key "deep" for long. */
export type Depth = "short" | "medium" | "long";

export interface KeyPoint {
  claim: string;
  detail: string;
  /** Seconds into the source; null where the transcript carried no timing. */
  timestamp: number | null;
}

export interface Chapter {
  title: string;
  timestamp: number | null;
  /** Empty at the short depth, which lists chapters without retelling them. */
  summary: string;
}

/** One summary laid out for reading. "prose" is a summary from before the
 * structured format (or from a custom prompt in the older one): only `text`
 * carries it. */
export interface SummaryView {
  depth: Depth;
  format: "structured" | "prose";
  in_short?: string;
  key_points?: KeyPoint[];
  chapters?: Chapter[];
  action_items?: string[];
  /** What a conversation adds; absent for a video. */
  people?: { name: string; role: string }[];
  disagreements?: {
    question: string;
    positions: { speaker: string; position: string; timestamp: number | null }[];
  }[];
  references?: { text: string; kind?: string }[];
  text: string;
  word_count: number;
  read_minutes: number;
  language?: string;
  provider?: string;
  model?: string;
  input_tokens?: number;
  output_tokens?: number;
  generated_at: string;
}

export interface DepthState {
  depth: Depth;
  state: "stored" | "missing" | "generating" | "failed";
  error?: string;
  started_at?: string;
  read_minutes?: number;
}

export interface RelatedVideo {
  id: string;
  source: ContentSource;
  title: string;
  channel: string;
  /** The shared topic named as the reason. */
  topic: string;
  shared: number;
}

/** A row with its summary depths, as `GET /api/v1/videos/{id}` answers. */
export interface VideoDetail extends Video {
  /** The depth of the row's own summary, laid out in `structured`. */
  depth: Depth;
  depths: DepthState[];
  structured?: SummaryView;
  related?: RelatedVideo[];
}

export interface HybridMatch {
  id: string;
  youtube_id: string;
  source: ContentSource;
  source_url?: string;
  title: string;
  channel: string;
  summary: string;
  metadata: VideoMetadata;
  score: number;
  match_type: "keyword" | "semantic" | "both";
  created_at: string;
}

/** A run of a passage's text; the matching runs are the search term. */
export interface PassagePart {
  text: string;
  match?: boolean;
}

/** One place in a row where the search term stands. */
export interface Passage {
  kind: "in_short" | "key_point" | "chapter" | "action_item" | "summary" | "transcript";
  /** 1-based, with its title, for kind "chapter". */
  chapter?: number;
  chapter_title?: string;
  text: string;
  /** `text` split around the term, for marking. */
  parts: PassagePart[];
  /** Seconds into the source, or null where the part or the transcript has no timing. */
  timestamp: number | null;
  /** False for the one passage of a row that does not contain the term (found by
   * meaning, or by title, channel or topic). */
  exact: boolean;
  /** The passage starts and/or ends inside a longer text. */
  ellipsis?: "start" | "end" | "both";
}

export type MatchedIn = "summary+transcript" | "summary" | "transcript" | "none";

/** A search result with its passages (`passages` > 0 in the request). */
export interface SearchItem extends HybridMatch {
  thumbnail_url?: string;
  duration_seconds?: number;
  read_at?: string;
  matched_in?: MatchedIn;
  /** Every passage of the row; `passages` holds the first of them. */
  passage_count: number;
  passages?: Passage[];
}

/** Where a term stands in the whole library. */
export interface TermStats {
  term: string;
  in_summaries: { items: number; occurrences: number };
  in_transcripts: { items: number; occurrences: number };
  first_seen?: string;
  most_from?: ChannelCount;
  topics: TopicCount[];
}

export interface SearchAnswer {
  count: number;
  results: SearchItem[];
  warnings?: string[];
  /** Every row the query found, of which `by_keyword` contain it literally
   * and `by_meaning` were found by meaning alone. */
  total_items: number;
  by_keyword: number;
  by_meaning: number;
  has_more: boolean;
  /** Channels of all found rows, before the channel filter. */
  channels: ChannelCount[];
  /** Occurrences of the query in the summaries and transcripts of all found
   * rows. Only with passages. */
  passages_total: number;
  /** Only with passages. */
  term?: TermStats;
}

export interface SearchOptions {
  source?: ContentSource | "all";
  limit?: number;
  offset?: number;
  /** Passages per result (up to 50). Without it the answer has none. */
  passages?: number;
  where?: "all" | "summary" | "transcript";
  sort?: "relevance" | "newest";
  /** Exact channel name, one of `channels` of an earlier answer. */
  channel?: string;
}

/** The passages of one row for a query. */
export interface VideoPassages {
  matched_in: MatchedIn;
  passage_count: number;
  in_summary: number;
  in_transcript: number;
  passages: Passage[];
}

export interface ListResponse {
  total: number;
  count: number;
  videos: Video[];
}

export interface ChannelCount {
  channel: string;
  count: number;
}

export interface TopicCount {
  topic: string;
  count: number;
}

export interface DailyCount {
  date: string;
  count: number;
}

export interface VideoStats {
  total_count: number;
  total_duration_seconds: number;
  /** Finished summaries nobody opened yet. */
  unread_count: number;
  by_status: Record<string, number>;
  by_source: Record<string, number>;
  by_channel: ChannelCount[];
  top_topics: TopicCount[];
  daily_activity: DailyCount[];
  /** What the summaries now stored cost to write: each row's own, plus every
   * further depth stored for it. Replaced summaries are not in it. */
  summary_tokens: { input: number; output: number; summaries: number };
}

// API functions

/**
 * A 401 means application login is configured and this browser has no
 * session. The whole app needs one, so it leaves for the login page and comes
 * back to where it was. The login page itself is exempt, or a 401 there would
 * reload it forever.
 */
function redirectOnUnauthenticated(res: Response) {
  if (res.status !== 401 || window.location.pathname === "/login") return;
  const next = window.location.pathname + window.location.search;
  window.location.assign(`/login?next=${encodeURIComponent(next)}`);
}

async function checked(res: Response): Promise<Response> {
  if (!res.ok) {
    redirectOnUnauthenticated(res);
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, body.error || res.statusText);
  }
  return res;
}

/** An error answer of the API, with its status for callers that branch on it. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function fetchJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await checked(await fetch(url, init));
  return res.json();
}

function sendJSON<T>(method: string, url: string, body?: unknown): Promise<T> {
  return fetchJSON(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// The server defaults `source` to "youtube", so a call without it stays
// video-only. Pass "podcast" or "all" to widen it.
export function listVideos(opts?: {
  channel?: string;
  /** Matches the stored channel value verbatim — what the facet controls send,
   * where `channel` is an ILIKE partial match. */
  channelExact?: string;
  language?: string;
  topic?: string;
  status?: string;
  source?: ContentSource | "all";
  /** "unread" or "read"; both leave out rows that are not finished. */
  read?: "unread" | "read";
  /** Added in the last week, month or year. Not together with `from`. */
  added?: "week" | "month" | "year";
  /** Added on or after this date (2026-11-01) or RFC 3339 time. */
  from?: string;
  /** Added up to and including this date, or before this RFC 3339 time. */
  to?: string;
  limit?: number;
  offset?: number;
}): Promise<ListResponse> {
  const params = new URLSearchParams();
  if (opts?.channel) params.set("channel", opts.channel);
  if (opts?.channelExact) params.set("channel_exact", opts.channelExact);
  if (opts?.language) params.set("language", opts.language);
  if (opts?.topic) params.set("topic", opts.topic);
  if (opts?.status) params.set("status", opts.status);
  if (opts?.source) params.set("source", opts.source);
  if (opts?.read) params.set("read", opts.read);
  if (opts?.added) params.set("added", opts.added);
  if (opts?.from) params.set("from", opts.from);
  if (opts?.to) params.set("to", opts.to);
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.offset) params.set("offset", String(opts.offset));
  const qs = params.toString();
  return fetchJSON(`/api/v1/videos${qs ? `?${qs}` : ""}`);
}

export function getVideo(id: string): Promise<VideoDetail> {
  return fetchJSON(`/api/v1/videos/${id}`);
}

/** One timed caption line. Compact keys because a long video carries
 * thousands: s = start seconds, d = duration seconds, t = text. */
/** One stored depth; rejects with a 404 ApiError when it has not been written. */
export function getSummary(id: string, depth: Depth): Promise<SummaryView> {
  return fetchJSON(`/api/v1/videos/${id}/summaries/${depth}`);
}

/** Where one stored depth downloads as a PDF: a plain link, so the browser
 *  saves the file under the server's name for it. */
export function summaryPdfUrl(id: string, depth: Depth): string {
  return `/api/v1/videos/${id}/summaries/${depth}/pdf`;
}

/** The length control: reports a stored depth, starts writing a missing one. */
export function ensureSummary(id: string, depth: Depth): Promise<DepthState> {
  return sendJSON("POST", `/api/v1/videos/${id}/summaries/${depth}`);
}

/** Records that the reading view opened this summary. */
export function markRead(id: string): Promise<{ status: string }> {
  return sendJSON("POST", `/api/v1/videos/${id}/read`);
}

export interface TranscriptSegment {
  s: number;
  d: number;
  t: string;
}

export interface SegmentsResponse {
  /** False for podcast rows, Voxtral-transcribed rows and videos InnerTube
   * has no captions for — the plain transcript is all there is. */
  available: boolean;
  segments: TranscriptSegment[];
}

/** The server fetches and stores segments on first use, so this call can take
 * an InnerTube round-trip for videos summarized before segments existed. */
export function getVideoSegments(id: string): Promise<SegmentsResponse> {
  return fetchJSON(`/api/v1/videos/${id}/segments`);
}

/** Where the full transcript downloads as Markdown: a plain link, so the
 *  browser saves the file under the server's name for it. */
export function transcriptMarkdownUrl(id: string): string {
  return `/api/v1/videos/${id}/transcript.md`;
}

/** The same Markdown as text, for handing to Claude. */
export async function getTranscriptMarkdown(id: string): Promise<string> {
  const res = await checked(await fetch(`${transcriptMarkdownUrl(id)}?inline=1`));
  return res.text();
}

export async function deleteVideo(id: string): Promise<void> {
  await checked(await fetch(`/api/v1/videos/${id}`, { method: "DELETE" }));
}

export function resummarizeVideo(
  id: string,
  level: string,
  language?: string,
  provider?: string
): Promise<{ message: string; level: string }> {
  const payload: Record<string, string> = { level };
  if (language) payload.language = language;
  if (provider) payload.provider = provider;
  return fetchJSON(`/api/v1/videos/${id}/resummarize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function submitVideo(
  url: string
): Promise<{ status: string; youtube_id: string }> {
  return fetchJSON("/api/v1/videos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

export function retryVideo(
  id: string
): Promise<{ status: string }> {
  return fetchJSON(`/api/v1/videos/${id}/retry`, { method: "POST" });
}

export function retryAllFailed(): Promise<{ retried: number }> {
  return fetchJSON("/api/v1/videos/retry-all", { method: "POST" });
}

export function transcribeVideo(
  id: string
): Promise<{ status: string }> {
  return fetchJSON(`/api/v1/videos/${id}/transcribe`, { method: "POST" });
}

export function transcribeAllNoCaptions(): Promise<{ transcribing: number }> {
  return fetchJSON("/api/v1/videos/transcribe-all", { method: "POST" });
}

export interface TopicConsolidation {
  before: number;
  after: number;
  merged: number;
  updated_videos: number;
  mapping: Record<string, string>;
}

/** Asks the configured LLM to merge near-duplicate topic tags across the
 * whole library and applies the mapping. One model call; synchronous. */
export function consolidateTopics(): Promise<TopicConsolidation> {
  return fetchJSON("/api/v1/videos/consolidate-topics", { method: "POST" });
}

export interface ProvidersInfo {
  providers: string[];
  default: string;
  selected_provider: string;
  selected_model: string;
}

export interface ModelInfo {
  id: string;
  display_name: string;
  provider: string;
}

export interface ModelsResponse {
  models: ModelInfo[];
  selected_provider: string;
  selected_model: string;
}

export function fetchProviders(): Promise<ProvidersInfo> {
  return fetchJSON("/api/v1/config/providers");
}

/** Which optional integrations this deployment has configured. */
export interface Features {
  podcasts: boolean;
  cast2md_url: string;
  // True for an admin (`users.is_admin`). Gates the service-wide LLM settings
  // and user management.
  is_admin: boolean;
  /** Who the request was resolved to. */
  user_id: number;
  login: string;
  display_name: string;
  /** Application login is configured (an `auth:` block). Without it the
   * identity comes from Tailscale alone. */
  auth_enabled: boolean;
  /** How this request was authenticated: "password" or "oidc" for a session,
   * "tailscale" for the WhoIs fallback, empty without application login. */
  auth_method: "" | "password" | "oidc" | "tailscale" | "token";
}

export function fetchFeatures(): Promise<Features> {
  return fetchJSON("/api/v1/config/features");
}

/** One channel of the library. Artwork is present when the channel is
 * followed (or is a subscribed podcast feed). */
export interface ChannelFacet {
  channel: string;
  count: number;
  thumbnail_url?: string;
}

/** The library's navigable dimensions: channels and LLM topics of completed
 * rows, with counts. */
export interface VideoFacets {
  channels: ChannelFacet[];
  topics: TopicCount[];
  /** Language codes of the finished rows, the most frequent first. */
  languages: { language: string; count: number }[];
}

export function fetchVideoFacets(source?: ContentSource | "all"): Promise<VideoFacets> {
  const params = new URLSearchParams();
  if (source) params.set("source", source);
  const qs = params.toString();
  return fetchJSON(`/api/v1/videos/facets${qs ? `?${qs}` : ""}`);
}

export function fetchStats(source?: ContentSource | "all"): Promise<VideoStats> {
  const params = new URLSearchParams();
  if (source) params.set("source", source);
  const qs = params.toString();
  return fetchJSON(`/api/v1/stats${qs ? `?${qs}` : ""}`);
}

// Settings API

export interface WebhookInfo {
  token: string;
}

export interface KarakeepStatus {
  configured: boolean;
  base_url: string;
}

export interface ImportResult {
  total: number;
  imported: number;
  skipped: number;
}

export interface FeedInfo {
  token: string;
  urls: {
    videos: string;
    podcasts: string;
    all: string;
  };
}

export function fetchFeedInfo(): Promise<FeedInfo> {
  return fetchJSON("/api/v1/settings/feed");
}

export function fetchWebhookInfo(): Promise<WebhookInfo> {
  return fetchJSON("/api/v1/settings/webhook");
}

export function fetchKarakeepStatus(): Promise<KarakeepStatus> {
  return fetchJSON("/api/v1/settings/karakeep");
}

export function importKarakeepBookmarks(): Promise<ImportResult> {
  return fetchJSON("/api/v1/settings/karakeep/import", { method: "POST" });
}

export function setKarakeepAPIKey(
  apiKey: string
): Promise<{ status: string }> {
  return fetchJSON("/api/v1/settings/karakeep", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey }),
  });
}

export interface LLMSettings {
  mistral_configured: boolean;
  anthropic_configured: boolean;
  /** Set when Claude goes through the tailnet AI gateway; no key is used then. */
  anthropic_gateway?: string;
  /** The model the library's search vectors come from. */
  embedding_model: string;
  provider: string;
}

/** Every field is optional: omitting one leaves it unchanged, sending an empty
 * string clears it. That is how the Anthropic key is removed again. */
export interface LLMSettingsUpdate {
  mistral_api_key?: string;
  anthropic_api_key?: string;
  provider?: string;
}

export function fetchLLMSettings(): Promise<LLMSettings> {
  return fetchJSON("/api/v1/settings/llm");
}

export function updateLLMSettings(
  update: LLMSettingsUpdate
): Promise<LLMSettings> {
  return fetchJSON("/api/v1/settings/llm", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(update),
  });
}

export interface SummaryPromptsInfo {
  source: ContentSource;
  medium: string;
  deep: string;
  default_medium: string;
  default_deep: string;
}

export function fetchSummaryPrompts(
  source: ContentSource = "youtube"
): Promise<SummaryPromptsInfo> {
  return fetchJSON(`/api/v1/settings/prompts?source=${source}`);
}

export function setSummaryPrompt(
  source: ContentSource,
  level: string,
  prompt: string
): Promise<{ status: string }> {
  return fetchJSON("/api/v1/settings/prompts", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, level, prompt }),
  });
}

// Podcasts

export interface PodcastFeed {
  feed_id: string;
  title: string;
  image_url?: string;
  episode_count: number;
  /** Episodes cast2md has a transcript for — what "Summarize all" would take. */
  completed_count: number;
  /** Episodes cast2md could still transcribe — what "Transcribe all" would queue. */
  transcribable_count: number;
  subscribed: boolean;
  detail_level: string;
  initial_backfill: number;
  initialized: boolean;
  summarized_count: number;
  last_polled_at?: string;
  last_error?: string;
}

export interface BatchResult {
  queued: number;
  skipped: number;
  message?: string;
}

export interface PodcastFeedsResponse {
  count: number;
  feeds: PodcastFeed[];
  cast2md_url: string;
}

export interface EpisodePreview {
  episode_id: number;
  feed_id: string;
  feed_title: string;
  title: string;
  description?: string;
  duration_seconds?: number;
  published_at?: string;
  status: string;
  image_url?: string;
  source_url: string;
  existing_id?: string;
  existing_status?: string;
}

export function listPodcastFeeds(): Promise<PodcastFeedsResponse> {
  return fetchJSON("/api/v1/podcasts/feeds");
}

export function setPodcastSubscription(
  feedID: string,
  enabled: boolean,
  detailLevel: string,
  initialBackfill?: number
): Promise<unknown> {
  return fetchJSON(`/api/v1/podcasts/feeds/${feedID}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      enabled,
      detail_level: detailLevel,
      // Omitted rather than null, so the server keeps the stored value.
      ...(initialBackfill === undefined ? {} : { initial_backfill: initialBackfill }),
    }),
  });
}

/** Summarize every episode cast2md already has a transcript for. */
export function summarizeAllPodcastFeed(feedID: string): Promise<BatchResult> {
  return fetchJSON(`/api/v1/podcasts/feeds/${feedID}/summarize-all`, { method: "POST" });
}

/** Ask cast2md to download and transcribe the rest of a feed. */
export function transcribeAllPodcastFeed(feedID: string): Promise<BatchResult> {
  return fetchJSON(`/api/v1/podcasts/feeds/${feedID}/transcribe-all`, { method: "POST" });
}

export function backfillPodcastFeed(
  feedID: string,
  limit: number
): Promise<{ queued: number; skipped: number }> {
  return fetchJSON(`/api/v1/podcasts/feeds/${feedID}/backfill`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ limit }),
  });
}

export function getEpisodePreview(episodeID: number): Promise<EpisodePreview> {
  return fetchJSON(`/api/v1/podcasts/episodes/${episodeID}`);
}

export function submitEpisode(
  episodeID: number,
  level?: string
): Promise<Video> {
  return fetchJSON("/api/v1/podcasts/episodes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ episode_id: episodeID, level }),
  });
}

// Channels inbox

export interface ChannelSubscription {
  id: number;
  user_id: number;
  channel_id: string;
  title: string;
  thumbnail_url?: string;
  enabled: boolean;
  /** The last attempt, successful or not. */
  last_polled_at?: string;
  last_error?: string;
  /** Poll cycles in a row that ended in 404 on every attempt. */
  feed_misses: number;
  /** The last poll that read the feed. */
  last_success_at?: string;
  created_at: string;
  updated_at: string;
  /** Items still awaiting triage; filled by the list endpoint. */
  new_count: number;
  /** The channel's summarized videos; filled by the list endpoint. */
  library_count: number;
  /** The feed has been missing for long enough that the channel is probably
   * renamed or deleted. One missed cycle is not that. */
  feed_not_found: boolean;
}

export interface InboxItem {
  id: number;
  subscription_id: number;
  user_id: number;
  youtube_id: string;
  title: string;
  published_at?: string;
  state: "new" | "queued" | "dismissed";
  created_at: string;
  updated_at: string;
  channel_title: string;
}

export interface ChannelsResponse {
  count: number;
  channels: ChannelSubscription[];
}

export interface InboxResponse {
  total: number;
  count: number;
  items: InboxItem[];
}

export function listChannels(): Promise<ChannelsResponse> {
  return fetchJSON("/api/v1/channels");
}

/** Accepts a channel URL, an @handle or a bare handle. Subscribing runs the
 * first poll in place, so the inbox is filled when this resolves. */
export function addChannel(url: string): Promise<ChannelSubscription> {
  return fetchJSON("/api/v1/channels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

/** Follows every channel in a pasted Google Takeout subscriptions.csv. The
 * inboxes fill through a background poll pass, not inside this request. */
export function importChannels(csv: string): Promise<{ imported: number; skipped: number }> {
  return fetchJSON("/api/v1/channels/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ csv }),
  });
}

export function setChannelEnabled(id: number, enabled: boolean): Promise<{ status: string }> {
  return fetchJSON(`/api/v1/channels/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export function deleteChannel(id: number): Promise<{ status: string }> {
  return fetchJSON(`/api/v1/channels/${id}`, { method: "DELETE" });
}

export function listInbox(opts?: {
  subscriptionId?: number;
  limit?: number;
  offset?: number;
}): Promise<InboxResponse> {
  const params = new URLSearchParams();
  if (opts?.subscriptionId) params.set("subscription_id", String(opts.subscriptionId));
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.offset) params.set("offset", String(opts.offset));
  const qs = params.toString();
  return fetchJSON(`/api/v1/inbox${qs ? `?${qs}` : ""}`);
}

/** Sends the video through the normal pipeline and returns its library row —
 * "Watch" navigates to it, "Summarize" stays. One backend action either way. */
export function summarizeInboxItem(id: number): Promise<Video> {
  return fetchJSON(`/api/v1/inbox/${id}/summarize`, { method: "POST" });
}

export function dismissInboxItem(id: number): Promise<{ status: string }> {
  return fetchJSON(`/api/v1/inbox/${id}/dismiss`, { method: "POST" });
}

export function dismissAllInbox(): Promise<{ dismissed: number }> {
  return fetchJSON("/api/v1/inbox/dismiss-all", { method: "POST" });
}

export function fetchModels(): Promise<ModelsResponse> {
  return fetchJSON("/api/v1/config/models");
}

export function setModel(
  provider: string,
  model: string
): Promise<{ status: string }> {
  return fetchJSON("/api/v1/settings/model", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, model }),
  });
}

// ── Login and accounts ──────────────────────────────────────────────────────

export interface LoginMethod {
  type: "oidc" | "password";
  display_name?: string;
  start_url?: string;
}

/** The enabled login methods, or null when login is not configured (404). */
export async function fetchLoginMethods(): Promise<LoginMethod[] | null> {
  const res = await fetch("/auth/methods");
  if (res.status === 404) return null;
  const body = await (await checked(res)).json();
  return body.methods ?? [];
}

/** Whether this browser has a session. */
export async function fetchSession(): Promise<{ login: string; display_name: string } | null> {
  const res = await fetch("/auth/me");
  if (!res.ok) return null;
  return res.json();
}

/** Password login. Errors carry the status: 401 wrong credentials, 403 no
 * account, 429 rate-limited. */
export async function login(username: string, password: string): Promise<void> {
  const res = await fetch("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, body.error || res.statusText);
  }
}

export async function logout(): Promise<void> {
  await checked(await fetch("/auth/logout", { method: "POST" }));
}

export interface AuthSession {
  id: number;
  method: string;
  login: string;
  created_at: string;
  expires_at: string;
  last_used_at: string;
  client_ip: string;
  user_agent: string;
  current: boolean;
}

export interface LinkedIdentity {
  issuer: string;
  subject: string;
  email: string;
  created_at: string;
  can_unlink?: boolean;
}

export interface Account {
  user_id: number;
  login: string;
  methods: ("oidc" | "password")[];
  password_username: string;
  sessions: AuthSession[];
  identities: LinkedIdentity[];
}

export function fetchAccount(): Promise<Account> {
  return fetchJSON("/api/v1/account");
}

export function revokeSession(id: number): Promise<{ status: string }> {
  return sendJSON("DELETE", `/api/v1/account/sessions/${id}`);
}

export function changePassword(current: string, password: string): Promise<{ status: string }> {
  return sendJSON("PUT", "/api/v1/account/password", { current, password });
}

export function unlinkIdentity(issuer: string, subject: string): Promise<{ status: string }> {
  return sendJSON("POST", "/api/v1/account/identities/unlink", { issuer, subject });
}

export type TokenScope = "mcp" | "api";

/** A personal access token. Zero times ("0001-01-01T00:00:00Z") mean never
 * used or no expiry. */
export interface AccessToken {
  id: number;
  name: string;
  scopes: TokenScope[];
  created_at: string;
  expires_at: string;
  last_used_at: string;
  expired: boolean;
}

export function listTokens(): Promise<{ tokens: AccessToken[] }> {
  return fetchJSON("/api/v1/account/tokens");
}

/** Creates a token; `token` in the answer is the secret, returned this once. */
export function createToken(
  name: string,
  scopes: TokenScope[],
  expiresInDays: number,
): Promise<AccessToken & { token: string }> {
  return sendJSON("POST", "/api/v1/account/tokens", { name, scopes, expires_in_days: expiresInDays });
}

export function revokeToken(id: number): Promise<{ status: string }> {
  return sendJSON("DELETE", `/api/v1/account/tokens/${id}`);
}

export interface ManagedUser {
  id: number;
  login: string;
  display_name: string;
  is_admin: boolean;
  disabled_at?: string;
  created_at: string;
  last_seen: string;
  items: number;
  password_username: string;
  identities: LinkedIdentity[];
}

export function listUsers(): Promise<{ users: ManagedUser[] }> {
  return fetchJSON("/api/v1/admin/users");
}

export function createUser(username: string, password: string, isAdmin: boolean): Promise<ManagedUser> {
  return sendJSON("POST", "/api/v1/admin/users", { username, password, is_admin: isAdmin });
}

export function updateUser(id: number, change: { disabled?: boolean; is_admin?: boolean }): Promise<{ status: string }> {
  return sendJSON("PUT", `/api/v1/admin/users/${id}`, change);
}

export function setUserPassword(id: number, password: string): Promise<{ status: string }> {
  return sendJSON("PUT", `/api/v1/admin/users/${id}/password`, { password });
}

export function deleteUser(id: number): Promise<{ status: string }> {
  return sendJSON("DELETE", `/api/v1/admin/users/${id}`);
}

export interface AccountPolicy {
  mode: "closed" | "oidc_auto";
  email_domains: string[];
}

export function fetchAccountPolicy(): Promise<AccountPolicy> {
  return fetchJSON("/api/v1/admin/account-policy");
}

export function saveAccountPolicy(p: AccountPolicy): Promise<AccountPolicy> {
  return sendJSON("PUT", "/api/v1/admin/account-policy", p);
}

/** Follows a channel the library holds videos of but no subscription for, by
 * its name there. The server finds the channel through its newest video. */
export function followLibraryChannel(channel: string): Promise<ChannelSubscription> {
  return fetchJSON("/api/v1/channels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ channel }),
  });
}

/** Search with paging, order, a channel filter and, with `passages`, the
 * passages of each result and the term's statistics. */
export function search(query: string, opts?: SearchOptions): Promise<SearchAnswer> {
  const params = new URLSearchParams({ q: query });
  if (opts?.source) params.set("source", opts.source);
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.offset) params.set("offset", String(opts.offset));
  if (opts?.passages) params.set("passages", String(opts.passages));
  if (opts?.where && opts.where !== "all") params.set("where", opts.where);
  if (opts?.sort && opts.sort !== "relevance") params.set("sort", opts.sort);
  if (opts?.channel) params.set("channel_exact", opts.channel);
  return fetchJSON(`/api/v1/search?${params}`);
}

/** Every passage of one row for a query: what a result holds back behind
 * "N more passages". */
export function getVideoPassages(
  id: string,
  query: string,
  where?: "all" | "summary" | "transcript",
): Promise<VideoPassages> {
  const params = new URLSearchParams({ q: query });
  if (where && where !== "all") params.set("where", where);
  return fetchJSON(`/api/v1/videos/${id}/passages?${params}`);
}
