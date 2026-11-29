import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchStats, fetchVideoFacets, listVideos } from "../api.ts";
import { DayLabel, FeedLead, FeedRow } from "../components/FeedRow.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import PageHead from "../components/PageHead.tsx";
import { useShowToast } from "../components/Toast.tsx";
import { Blank } from "../components/states.tsx";
import { CloudOffIcon, PlusIcon, SlidersIcon, WarningIcon } from "../components/icons.tsx";
import { clock } from "../display.ts";
import { usePodcastsEnabled } from "../features.ts";
import { useInboxCount } from "../hooks/useInboxCount.ts";
import { ADD_EVENT, countToday, dayHeading, groupByDay, parseFeedType, plural, sourceOf, type FeedType } from "../today.ts";
import "./today.css";

/** Rows per load. "Earlier days" asks for this many more. */
const PAGE_SIZE = 20;
/** How many channels and topics the rail lists. */
const TOP = 5;

const TYPES: { key: FeedType; label: string }[] = [
  { key: "all", label: "All" },
  { key: "videos", label: "Videos" },
  { key: "podcasts", label: "Podcasts" },
];

/* The share target (GET /submit) can only report back through the URL it
   redirects to, which is this page. The parameter is stripped again with
   `replace`, or a reload would repeat the toast for a job queued once. */
function useShareTargetToast() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const showToast = useShowToast();
  const submitted = params.get("submitted");
  const submitError = params.get("submit_error");
  useEffect(() => {
    if (!submitted && !submitError) return;
    if (submitted) {
      for (const key of ["videos", "stats"]) queryClient.invalidateQueries({ queryKey: [key] });
      showToast("Queued. It appears here once the summary is ready.");
    } else if (submitError === "invalid_url") {
      showToast("That link carries no YouTube video ID.");
    } else {
      showToast("Submission failed.");
    }
    const next = new URLSearchParams(params);
    next.delete("submitted");
    next.delete("submit_error");
    setParams(next, { replace: true });
    // Runs on the parameter, not on the identity of the callbacks above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitted, submitError]);
}

export default function TodayPage() {
  const podcasts = usePodcastsEnabled();
  const [params, setParams] = useSearchParams();
  const type = parseFeedType(params.get("type"), podcasts);
  const source = sourceOf(type);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const inbox = useInboxCount();
  useShareTargetToast();

  // A different type starts again at the first page.
  useEffect(() => setLimit(PAGE_SIZE), [type]);

  // Finished summaries of both sources, newest first. Today is what there is
  // to read; rows still in the queue or failed are the Inbox's.
  const feed = useQuery({
    queryKey: ["videos", "today", source, limit],
    queryFn: () => listVideos({ source, status: "completed", limit }),
    placeholderData: keepPreviousData,
    // A summary that finishes appears without a reload. The same interval is
    // the retry after a failure, so the failure shows at once instead of
    // after three silent attempts.
    refetchInterval: 10_000,
    retry: false,
  });

  // The status line counts the whole library, whatever the type filter says.
  const stats = useQuery({
    queryKey: ["stats", podcasts ? "all" : "youtube"],
    queryFn: () => fetchStats(podcasts ? "all" : "youtube"),
    refetchInterval: 10_000,
  });
  const facets = useQuery({
    queryKey: ["videos", "facets", source],
    queryFn: () => fetchVideoFacets(source),
  });

  const rows = feed.data?.videos ?? [];
  const total = feed.data?.total ?? 0;
  const newToday = countToday(stats.data?.daily_activity, new Date());
  const failed = stats.data?.by_status?.failed ?? 0;
  const inLibrary = stats.data?.by_status?.completed;

  // The lead is the newest summary of the unfiltered feed.
  const lead = type === parseFeedType(null, podcasts) && rows.length > 0 ? rows[0] : null;
  const groups = groupByDay(lead ? rows.slice(1) : rows);

  const setType = (next: FeedType) => {
    const p = new URLSearchParams(params);
    if (next === "all") p.delete("type");
    else p.set("type", next);
    setParams(p, { replace: true });
  };

  const channels = (facets.data?.channels ?? []).slice(0, TOP);
  const topics = (facets.data?.topics ?? []).slice(0, TOP);

  return (
    <div className="page today">
      <PageHead label={dayHeading(new Date())} accent title="Today">
        {newToday === undefined ? <Skel w={110} h={12} /> : <span>{plural(newToday, "new summary", "new summaries")}</span>}
        {inbox > 0 ? <Link to="/inbox">{inbox.toLocaleString()} in the inbox</Link> : null}
        {failed > 0 ? (
          <Link to="/inbox?view=failed" className="is-alert">
            <WarningIcon size={14} />
            {failed.toLocaleString()} failed
          </Link>
        ) : null}
        {inLibrary === undefined ? <Skel w={90} h={12} /> : <span className="is-mono">{inLibrary.toLocaleString()} in library</span>}
      </PageHead>

      <div className="today-cols">
        <aside aria-label="Filters" className="today-rail">
          <div className={podcasts ? "today-rail-top" : "today-rail-top is-bare"}>
            {podcasts ? (
              <div role="group" aria-label="Type" className="seg">
                {TYPES.map((t) => (
                  <button key={t.key} type="button" aria-pressed={type === t.key} onClick={() => setType(t.key)}>
                    {t.label}
                  </button>
                ))}
              </div>
            ) : (
              <span />
            )}
            <button
              type="button"
              className={`btn today-filters-btn${filtersOpen ? " is-open" : ""}`}
              aria-expanded={filtersOpen}
              aria-controls="today-filters"
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <SlidersIcon size={14} />
              Filters
            </button>
          </div>

          <div id="today-filters" className={`today-facets${filtersOpen ? " is-open" : ""}`}>
            {channels.length > 0 ? (
              <div>
                <h2 className="label">Channels</h2>
                <ul>
                  {channels.map((c) => (
                    <li key={c.channel}>
                      <Link to={`/library?channel=${encodeURIComponent(c.channel)}`} className="today-facet">
                        <ChannelAvatar name={c.channel} src={c.thumbnail_url} />
                        <span className="today-facet-name">{c.channel}</span>
                        <span className="today-facet-count">{c.count}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link to="/channels" className="today-more">
                  All channels
                </Link>
              </div>
            ) : null}
            {topics.length > 0 ? (
              <div>
                <h2 className="label">Topics</h2>
                <ul>
                  {topics.map((t) => (
                    <li key={t.topic}>
                      <Link to={`/library?topic=${encodeURIComponent(t.topic)}`} className="today-facet is-topic">
                        <span className="today-facet-name">{t.topic}</span>
                        <span className="today-facet-count">{t.count}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link to="/library" className="today-more">
                  All topics
                </Link>
              </div>
            ) : null}
          </div>
        </aside>

        <div className="today-feed">
          {feed.error ? (
            <Unreachable
              error={feed.error as Error}
              loadedAt={feed.data ? feed.dataUpdatedAt : 0}
              busy={feed.isFetching}
              onRetry={() => feed.refetch()}
            />
          ) : null}

          {feed.isLoading ? (
            <FeedSkeleton />
          ) : rows.length === 0 && !feed.error ? (
            <EmptyToday filtered={type !== parseFeedType(null, podcasts)} onShowAll={() => setType("all")} />
          ) : (
            <>
              {lead ? <FeedLead row={lead} /> : null}
              {groups.map((group, i) => (
                <section key={group.key} className={lead || i > 0 ? "today-day" : "today-day is-first"}>
                  <DayLabel at={group.at} />
                  {group.items.map((row) => (
                    <FeedRow key={row.id} row={row} />
                  ))}
                </section>
              ))}
              {rows.length < total ? (
                <div className="today-earlier">
                  <button type="button" className="btn" disabled={feed.isFetching} onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                    Earlier days
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** A channel's avatar where it has one that loads, its initial otherwise. */
function ChannelAvatar({ name, src }: { name: string; src?: string }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    // no-referrer: yt3.googleusercontent answers a CORB-blocked non-image to
    // a foreign referrer.
    return (
      <img
        className="today-avatar"
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className="initial is-md" aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/* The feed could not be fetched. What was loaded stays below this row; only
   the banner says the list may be stale. */
function Unreachable({
  error,
  loadedAt,
  busy,
  onRetry,
}: {
  error: Error;
  loadedAt: number;
  busy: boolean;
  onRetry: () => void;
}) {
  return (
    <div role="status" className="today-offline">
      <CloudOffIcon size={18} />
      <div>
        <p>
          <strong>vimmary cannot be reached.</strong>{" "}
          {loadedAt ? `Showing what was loaded at ${clock(new Date(loadedAt).toISOString())}.` : "Nothing could be loaded yet."}
        </p>
        <p className="today-offline-detail">GET /api/v1/videos · {error.message}</p>
      </div>
      <button type="button" className="btn" disabled={busy} onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

function EmptyToday({ filtered, onShowAll }: { filtered: boolean; onShowAll: () => void }) {
  if (filtered) {
    return (
      <Blank
        label="Nothing here"
        title="No summaries of this type."
        actions={
          <button type="button" className="btn" onClick={onShowAll}>
            Show all
          </button>
        }
      />
    );
  }
  return (
    <Blank
      label="Nothing here yet"
      title="No summaries yet."
      actions={
        <>
          <button type="button" className="btn btn-primary" onClick={() => window.dispatchEvent(new CustomEvent(ADD_EVENT))}>
            <PlusIcon size={14} />
            Add a URL
          </button>
          <Link to="/settings?tab=karakeep" className="btn">
            Set up Karakeep
          </Link>
        </>
      }
      note={
        <>
          Bookmarks tagged in Karakeep arrive on their own. Channels you follow fill the <Link to="/inbox">Inbox</Link> with new
          videos to pick from.
        </>
      }
    >
      Add a YouTube URL and its transcript comes back as a summary you can read in two minutes.
    </Blank>
  );
}

/* Loading paints the frame: the day label's rule and the rows' rules are
   there at once, and each placeholder has the height of the text it is for. */
function FeedSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading summaries">
      <div aria-hidden>
        <div className="lead-item">
          <span className="thumb lead-item-art" style={{ background: "var(--fill)" }} />
          <div className="lead-item-text">
            <Skel w="45%" h={11} />
            <Skel w="92%" h={26} />
            <Skel w="100%" h={14} />
            <Skel w="70%" h={14} />
          </div>
        </div>
        <div className="today-day">
          <div className="rule-label">
            <Skel w={150} h={11} />
          </div>
          {[55, 62].map((w) => (
            <div key={w} className="feed-row">
              <span className="thumb is-sm feed-row-art" style={{ background: "var(--fill)" }} />
              <div className="feed-row-text" style={{ gap: 9, paddingTop: 2 }}>
                <Skel w={`${w}%`} h={10} />
                <Skel w="95%" h={16} />
                <Skel w="100%" h={12} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
