import { useEffect, useId, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  backfillPodcastFeed,
  fetchFeedInfo,
  fetchStats,
  listPodcastFeeds,
  setPodcastSubscription,
  summarizeAllPodcastFeed,
  transcribeAllPodcastFeed,
  type PodcastFeed,
} from "../api.ts";
import PageHead from "../components/PageHead.tsx";
import { InlineError } from "../components/states.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import { CheckIcon, MicIcon, WarningIcon } from "../components/icons.tsx";
import { DEPTHS, runtimeLabel, showLibraryLink, showPollLine } from "../subscriptions.ts";
import { libraryPath } from "../library.ts";
import "./podcasts.css";

/**
 * The shows view: which of cast2md's shows are summarized as their episodes
 * finish transcribing, at which depth, and the three bulk actions on a show.
 * It is everything Settings › Podcasts was, on a page of its own, reached
 * from Channels.
 */

const INITIAL_BACKFILLS = [0, 1, 3, 5, 10, 25];
const BACKFILL_SIZES = [5, 10, 25, 50];

function BackIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5l3 2" />
    </svg>
  );
}

function Cover({ feed, small }: { feed: PodcastFeed; small?: boolean }) {
  return (
    <div role="img" aria-label={`${feed.title} cover`} className={small ? "pc-cover is-sm" : "pc-cover"}>
      {feed.image_url ? (
        <img src={feed.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
      ) : (
        <MicIcon size={small ? 18 : 24} />
      )}
    </div>
  );
}

function DepthControl({
  value,
  labelledBy,
  disabled,
  onChange,
}: {
  value: string;
  labelledBy: string;
  disabled?: boolean;
  onChange: (level: string) => void;
}) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="seg">
      {DEPTHS.map((d) => (
        <button
          key={d.level}
          type="button"
          aria-pressed={value === d.level}
          disabled={disabled}
          onClick={() => {
            if (value !== d.level) onChange(d.level);
          }}
        >
          {d.label}
        </button>
      ))}
    </div>
  );
}

function initialLabel(n: number): string {
  return n === 0 ? "none" : `last ${n}`;
}

// Both bulk actions ask first, because both are unbounded in a way the small
// backfill is not: one spends a model call per episode of the back catalogue,
// the other starts downloads and transcription runs in cast2md.
type PendingBulk = "summarize" | "transcribe" | null;

/** The three bulk actions of a show, with their confirmations and results. */
function useShowActions(feed: PodcastFeed) {
  const queryClient = useQueryClient();
  const [backfillLimit, setBackfillLimit] = useState(BACKFILL_SIZES[0]);
  const [confirm, setConfirm] = useState<PendingBulk>(null);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["podcast-feeds"] });
    queryClient.invalidateQueries({ queryKey: ["podcasts"] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
  };

  const subscribe = useMutation({
    mutationFn: (next: { enabled: boolean; level: string; initialBackfill?: number }) =>
      setPodcastSubscription(feed.feed_id, next.enabled, next.level, next.initialBackfill),
    onSuccess: invalidate,
  });
  const backfill = useMutation({
    mutationFn: () => backfillPodcastFeed(feed.feed_id, backfillLimit),
    onSuccess: invalidate,
  });
  const summarizeAll = useMutation({
    mutationFn: () => summarizeAllPodcastFeed(feed.feed_id),
    onSuccess: () => {
      setConfirm(null);
      invalidate();
    },
  });
  const transcribeAll = useMutation({
    mutationFn: () => transcribeAllPodcastFeed(feed.feed_id),
    onSuccess: () => {
      setConfirm(null);
      invalidate();
    },
  });

  const busy = summarizeAll.isPending || transcribeAll.isPending;
  const error = (subscribe.error ?? backfill.error ?? summarizeAll.error ?? transcribeAll.error) as Error | undefined;

  return { backfillLimit, setBackfillLimit, confirm, setConfirm, subscribe, backfill, summarizeAll, transcribeAll, busy, error };
}

type ShowActions = ReturnType<typeof useShowActions>;

function BulkButtons({ feed, actions }: { feed: PodcastFeed; actions: ShowActions }) {
  const { backfillLimit, setBackfillLimit, setConfirm, backfill, busy } = actions;
  return (
    <div className="pc-actions">
      <label style={{ display: "flex", alignItems: "center" }}>
        <span className="sr-only">Backfill size</span>
        <select
          className="select pc-select"
          value={backfillLimit}
          onChange={(e) => setBackfillLimit(parseInt(e.target.value, 10))}
        >
          {BACKFILL_SIZES.map((n) => (
            <option key={n} value={n}>
              last {n}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn"
        disabled={backfill.isPending || busy}
        title="Summarize the newest completed episodes without moving the watermark"
        onClick={() => backfill.mutate()}
      >
        {backfill.isPending ? "Queueing…" : "Backfill"}
      </button>
      <span className="sep" aria-hidden />
      <button
        type="button"
        className="btn"
        disabled={busy || feed.completed_count === 0}
        title={feed.completed_count === 0 ? "cast2md has no transcript for this show yet" : undefined}
        onClick={() => setConfirm("summarize")}
      >
        Summarize all <span className="count">{feed.completed_count}</span>
      </button>
      <button
        type="button"
        className="btn"
        disabled={busy || feed.transcribable_count === 0}
        title={feed.transcribable_count === 0 ? "cast2md has transcribed every episode" : undefined}
        onClick={() => setConfirm("transcribe")}
      >
        Transcribe all <span className="count">{feed.transcribable_count}</span>
      </button>
    </div>
  );
}

function BulkOutcome({ feed, actions }: { feed: PodcastFeed; actions: ShowActions }) {
  const { confirm, setConfirm, backfill, summarizeAll, transcribeAll, busy, error } = actions;
  const episodes = (n: number) => `${n} ${n === 1 ? "episode" : "episodes"}`;
  return (
    <>
      {backfill.isSuccess ? (
        <p className="pc-result" role="status">
          <CheckIcon size={13} />
          Backfill: {backfill.data.queued} queued · {backfill.data.skipped} skipped
        </p>
      ) : null}
      {summarizeAll.isSuccess ? (
        <p className="pc-result" role="status">
          <CheckIcon size={13} />
          Summarize all: {summarizeAll.data.queued} queued · {summarizeAll.data.skipped} already done
        </p>
      ) : null}
      {transcribeAll.isSuccess ? (
        <p className="pc-result" role="status">
          <CheckIcon size={13} />
          Transcribe all: {transcribeAll.data.queued} queued in cast2md · {transcribeAll.data.skipped} skipped
        </p>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error.message}
        </p>
      ) : null}
      {confirm ? (
        <div
          role="group"
          aria-label={confirm === "summarize" ? "Confirm summarize all" : "Confirm transcribe all"}
          className="pc-confirm"
        >
          <p>{confirm === "summarize" ? "Summarize the whole feed?" : "Transcribe the whole feed?"}</p>
          <p>
            {confirm === "summarize"
              ? `${episodes(feed.completed_count)} ${feed.completed_count === 1 ? "has" : "have"} a transcript in cast2md. Each one costs a model call.`
              : `cast2md downloads and transcribes ${episodes(feed.transcribable_count)}. They arrive here as they finish${feed.subscribed ? "" : ", but only once this show is subscribed"}.`}
          </p>
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => (confirm === "summarize" ? summarizeAll.mutate() : transcribeAll.mutate())}
            >
              {busy ? "Working…" : "Go ahead"}
            </button>
            <button type="button" className="btn" onClick={() => setConfirm(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function SubscribedShow({ feed }: { feed: PodcastFeed }) {
  const actions = useShowActions(feed);
  const { subscribe } = actions;
  const depthId = useId();

  return (
    <li id={`show-${feed.feed_id}`} className="pc-show">
      <Cover feed={feed} />
      <div className="pc-show-body">
        <div className="pc-show-head">
          <div style={{ minWidth: 0 }}>
            <h3>
              <Link to={showLibraryLink(feed.title)}>{feed.title}</Link>
            </h3>
            <div className="pc-meta">
              {feed.completed_count} of {feed.episode_count} transcribed in cast2md · {feed.summarized_count}{" "}
              summarized here · {showPollLine(feed.last_polled_at)}
            </div>
          </div>
          <button
            type="button"
            className="btn"
            aria-label={`Unsubscribe from ${feed.title}`}
            disabled={subscribe.isPending}
            onClick={() => subscribe.mutate({ enabled: false, level: feed.detail_level })}
          >
            Unsubscribe
          </button>
        </div>

        {feed.last_error ? (
          <p className="pc-alert" role="alert">
            <WarningIcon size={15} />
            <span>
              <strong>Last poll failed:</strong> <span className="quoted-inline">{feed.last_error}</span> The poller
              tries again next interval.
            </span>
          </p>
        ) : !feed.initialized ? (
          // The first poll runs when the show is subscribed, so this only
          // appears when that attempt failed and the poller has to retry.
          <p className="pc-wait">
            <ClockIcon />
            <span>The first poll has not completed. The poller retries within a poll interval.</span>
          </p>
        ) : null}

        <div className="pc-settings">
          <div className="pair">
            <span id={depthId}>Depth</span>
            <DepthControl
              value={feed.detail_level}
              labelledBy={depthId}
              disabled={subscribe.isPending}
              onChange={(level) => subscribe.mutate({ enabled: true, level })}
            />
          </div>
          <label className="pair">
            On subscribe
            <select
              className="select pc-select"
              value={feed.initial_backfill}
              disabled={subscribe.isPending}
              onChange={(e) =>
                subscribe.mutate({
                  enabled: true,
                  level: feed.detail_level,
                  initialBackfill: parseInt(e.target.value, 10),
                })
              }
            >
              {INITIAL_BACKFILLS.map((n) => (
                <option key={n} value={n}>
                  {initialLabel(n)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <BulkButtons feed={feed} actions={actions} />
        <BulkOutcome feed={feed} actions={actions} />
      </div>
    </li>
  );
}

function OtherShow({ feed }: { feed: PodcastFeed }) {
  const actions = useShowActions(feed);
  const { subscribe } = actions;

  return (
    <li className="pc-other">
      <Cover feed={feed} small />
      <div className="pc-other-body">
        <div className="name">{feed.title}</div>
        <div className="pc-meta">
          {feed.completed_count} of {feed.episode_count} transcribed in cast2md · {feed.summarized_count} summarized
          here
        </div>
        <details>
          <summary>Summarize without subscribing</summary>
          <BulkButtons feed={feed} actions={actions} />
          <p className="small">Transcribed episodes reach vimmary only through the poll of a subscribed show.</p>
        </details>
        <BulkOutcome feed={feed} actions={actions} />
      </div>
      <button
        type="button"
        className="btn"
        aria-label={`Subscribe to ${feed.title}`}
        disabled={subscribe.isPending}
        onClick={() =>
          subscribe.mutate({ enabled: true, level: feed.detail_level, initialBackfill: feed.initial_backfill })
        }
      >
        {subscribe.isPending ? "Subscribing…" : "Subscribe"}
      </button>
    </li>
  );
}

/** The form at the top: pick a show, a depth and how much to summarize now. */
function SubscribeForm({ others }: { others: PodcastFeed[] }) {
  const queryClient = useQueryClient();
  const depthId = useId();
  const [feedID, setFeedID] = useState("");
  const [level, setLevel] = useState<string | null>(null);
  const [initial, setInitial] = useState<number | null>(null);

  const chosen = others.find((f) => f.feed_id === feedID) ?? others[0];
  // Until touched, depth and backfill follow what the show carries: the
  // service default, or what an earlier subscription left on it.
  const depth = level ?? chosen?.detail_level ?? "medium";
  const backfill = initial ?? chosen?.initial_backfill ?? 5;

  const subscribe = useMutation({
    mutationFn: () => setPodcastSubscription(chosen.feed_id, true, depth, backfill),
    onSuccess: () => {
      setFeedID("");
      setLevel(null);
      setInitial(null);
      queryClient.invalidateQueries({ queryKey: ["podcast-feeds"] });
      queryClient.invalidateQueries({ queryKey: ["podcasts"] });
    },
  });

  return (
    <form
      className="pc-subscribe"
      aria-labelledby="h-subscribe"
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen) subscribe.mutate();
      }}
    >
      <h2 id="h-subscribe">Subscribe to a show</h2>
      <div className="pc-subscribe-line">
        <label className="pc-field is-wide">
          Show in cast2md
          <select
            className="select"
            value={chosen?.feed_id ?? ""}
            disabled={others.length === 0 || subscribe.isPending}
            onChange={(e) => setFeedID(e.target.value)}
          >
            {others.length === 0 ? <option value="">Every show is subscribed</option> : null}
            {others.map((f) => (
              <option key={f.feed_id} value={f.feed_id}>
                {f.title} · {f.completed_count} of {f.episode_count} transcribed
              </option>
            ))}
          </select>
        </label>
        <div className="pc-field">
          <span id={depthId}>Summary depth</span>
          <DepthControl value={depth} labelledBy={depthId} disabled={subscribe.isPending} onChange={setLevel} />
        </div>
        <label className="pc-field">
          Summarize now
          <select
            className="select"
            value={backfill}
            disabled={subscribe.isPending}
            onChange={(e) => setInitial(parseInt(e.target.value, 10))}
          >
            {INITIAL_BACKFILLS.map((n) => (
              <option key={n} value={n}>
                {initialLabel(n)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-primary" disabled={!chosen || subscribe.isPending}>
          {subscribe.isPending ? "Subscribing…" : "Subscribe"}
        </button>
      </div>
      {subscribe.error ? (
        <p className="field-error" role="alert">
          {(subscribe.error as Error).message}
        </p>
      ) : null}
      <p className="hint">
        Only shows cast2md already has are listed; a new feed is added in cast2md first. Subscribing summarizes the
        chosen number of recent episodes now and takes the newest of them as the watermark, so later polls start after
        it.
      </p>
    </form>
  );
}

export default function PodcastsPage() {
  const location = useLocation();
  const feeds = useQuery({ queryKey: ["podcast-feeds"], queryFn: listPodcastFeeds, retry: false });
  const stats = useQuery({ queryKey: ["stats", "podcast"], queryFn: () => fetchStats("podcast") });
  const feed = useQuery({ queryKey: ["settings", "feed"], queryFn: fetchFeedInfo });

  const all = feeds.data?.feeds ?? [];
  const subscribed = all.filter((f) => f.subscribed);
  const others = all.filter((f) => !f.subscribed);
  const failed = subscribed.filter((f) => f.last_error);

  // "Manage" on Channels links to one show; the row exists only once the
  // feeds have loaded, which is after the browser gave up on the fragment.
  const loaded = feeds.isSuccess;
  useEffect(() => {
    if (!loaded || !location.hash) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [loaded, location.hash]);

  const episodes = stats.data?.total_count;
  const runtime = stats.data ? runtimeLabel(stats.data.total_duration_seconds) : undefined;

  return (
    <div className="page" style={{ paddingTop: 24 }}>
      <Link to="/channels" className="backlink">
        <BackIcon />
        Channels
      </Link>
      <div style={{ marginTop: 6 }}>
        <PageHead label="Shows from cast2md" title="Podcasts">
          {feeds.data ? <span>{subscribed.length} subscribed</span> : null}
          {feeds.data && others.length > 0 ? <span>{others.length} more in cast2md</span> : null}
          {failed.length > 0 ? (
            <a href={`#show-${failed[0].feed_id}`} className="is-alert">
              <WarningIcon size={14} />
              {failed.length} {failed.length === 1 ? "poll" : "polls"} failed
            </a>
          ) : null}
          {stats.data ? (
            <span className="is-mono">
              {episodes} {episodes === 1 ? "episode" : "episodes"} · {runtime}
            </span>
          ) : null}
        </PageHead>
      </div>

      <div className="pc-cols">
        <div className="pc-main">
          {feeds.isLoading ? (
            <div aria-busy="true" aria-label="Loading shows">
              <Skel w={220} h={20} />
              <div style={{ marginTop: 16 }}>
                <Skel w="80%" h={40} />
              </div>
            </div>
          ) : feeds.error ? (
            <InlineError error={feeds.error} onRetry={() => feeds.refetch()} />
          ) : (
            <>
              <SubscribeForm others={others} />

              <section className="pc-section" aria-labelledby="h-subscribed">
                <h2 id="h-subscribed" className="rule-label">
                  Subscribed · {subscribed.length}
                </h2>
                {subscribed.length === 0 ? (
                  <p className="pc-wait" style={{ marginTop: 14 }}>
                    No show is subscribed yet. Episodes are summarized only for shows subscribed here, or one at a time
                    from cast2md.
                  </p>
                ) : (
                  <ul className="pc-list">
                    {subscribed.map((f) => (
                      <SubscribedShow key={f.feed_id} feed={f} />
                    ))}
                  </ul>
                )}
              </section>

              {others.length > 0 ? (
                <section className="pc-section" aria-labelledby="h-others">
                  <h2 id="h-others" className="rule-label">
                    In cast2md, not subscribed · {others.length}
                  </h2>
                  <ul className="pc-list">
                    {others.map((f) => (
                      <OtherShow key={f.feed_id} feed={f} />
                    ))}
                  </ul>
                </section>
              ) : all.length === 0 ? (
                <p className="pc-wait" style={{ marginTop: 20 }}>
                  cast2md has no feeds yet.
                </p>
              ) : null}
            </>
          )}
        </div>

        <aside className="pc-rail" aria-label="About podcasts">
          <div>
            <h2 className="label">Episodes</h2>
            <dl className="pc-figures">
              <div>
                <dt>summarized</dt>
                <dd>{episodes ?? <Skel w={40} h={24} />}</dd>
              </div>
              <div>
                <dt>runtime</dt>
                <dd>{runtime ?? <Skel w={56} h={24} />}</dd>
              </div>
            </dl>
            <Link to={libraryPath({ type: "podcasts" })}>All episodes in the Library</Link>
          </div>
          <div>
            <h2 className="label">Atom feed</h2>
            <p>Episode summaries only. The token in the URL is the only access control.</p>
            {feed.data ? <a href={feed.data.urls.podcasts}>Open the podcast feed</a> : null}
          </div>
          <div>
            <h2 className="label">How it works</h2>
            <ul className="pc-how">
              <li>cast2md transcribes; vimmary summarizes what it has finished and never downloads audio.</li>
              <li>A subscribed show is polled; each episode past the watermark is summarized at the show's depth.</li>
              <li>
                <strong>Backfill</strong> and <strong>Summarize all</strong> never move the watermark.
              </li>
              <li>
                <strong>Transcribe all</strong> is the one action that makes cast2md work. Its results arrive through
                the poll.
              </li>
              <li>cast2md's “Summarize in vimmary” button opens a single episode here.</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
