import { useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchFeedInfo, fetchStats, fetchVideoFacets, listVideos } from "../api.ts";
import { FeedRow } from "../components/FeedRow.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import PageHead from "../components/PageHead.tsx";
import { Blank, InlineError } from "../components/states.tsx";
import { SlidersIcon, WarningIcon, XIcon } from "../components/icons.tsx";
import { usePodcastsEnabled } from "../features.ts";
import { inboxPath, parseInboxView } from "../inbox.ts";
import {
  LIBRARY_PAGE_SIZE,
  activeFilters,
  groupByMonth,
  languageLabel,
  libraryQuery,
  librarySource,
  monthHeading,
  pageCount,
  parseLibraryFilters,
  withoutFilter,
  type Added,
  type LibraryFilters,
  type ReadState,
} from "../library.ts";
import type { FeedType } from "../today.ts";
import "./library.css";

/** How many topics and channels the rail lists before "All N". */
const TOP = 5;

const TYPES: { key: FeedType; label: string }[] = [
  { key: "all", label: "All" },
  { key: "videos", label: "Videos" },
  { key: "podcasts", label: "Podcasts" },
];
const READ: { key: ReadState; label: string }[] = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
];
const ADDED: { key: Added; label: string }[] = [
  { key: "any", label: "Any" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "year", label: "Year" },
];

/** The statuses the Library used to filter by, and the Inbox view each is now. */
const STATUS_VIEW: Record<string, string> = { failed: "failed", no_captions: "captions", pending: "summarizing", processing: "summarizing" };

export default function LibraryPage() {
  const podcasts = usePodcastsEnabled();
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [allTopics, setAllTopics] = useState(false);
  const [allChannels, setAllChannels] = useState(false);

  const filters = parseLibraryFilters(params, podcasts);
  const source = librarySource(filters);
  const offset = (filters.page - 1) * LIBRARY_PAGE_SIZE;

  // Finished summaries of both sources unless the type filter says otherwise.
  // The endpoint's own default is videos only, so the source is always named.
  const list = useQuery({
    queryKey: ["videos", "library", source, filters.read, filters.added, filters.lang, filters.channel, filters.topic, offset],
    queryFn: () =>
      listVideos({
        source,
        status: "completed",
        read: filters.read === "unread" ? "unread" : undefined,
        added: filters.added === "any" ? undefined : filters.added,
        language: filters.lang || undefined,
        channelExact: filters.channel || undefined,
        topic: filters.topic || undefined,
        limit: LIBRARY_PAGE_SIZE,
        offset,
      }),
    placeholderData: keepPreviousData,
    enabled: !params.get("q") && !params.get("status"),
  });
  // The head counts the whole library, whatever is filtered below it.
  const stats = useQuery({
    queryKey: ["stats", podcasts ? "all" : "youtube"],
    queryFn: () => fetchStats(podcasts ? "all" : "youtube"),
  });
  const facets = useQuery({ queryKey: ["videos", "facets", source], queryFn: () => fetchVideoFacets(source) });
  const feed = useQuery({ queryKey: ["settings", "feed"], queryFn: fetchFeedInfo });

  // Links from before the redesign: the Library searched and listed the queue.
  const q = params.get("q");
  if (q) return <Navigate to={`/search?q=${encodeURIComponent(q)}`} replace />;
  const status = params.get("status");
  if (status) return <Navigate to={inboxPath(parseInboxView(STATUS_VIEW[status] ?? null))} replace />;

  const apply = (next: LibraryFilters) => {
    setParams(libraryQuery(next, podcasts).replace(/^\?/, ""));
  };
  const set = (patch: Partial<LibraryFilters>) => apply({ ...filters, page: 1, ...patch });

  const rows = list.data?.videos ?? [];
  const total = list.data?.total ?? 0;
  const pages = pageCount(total);
  const chips = activeFilters(filters, podcasts);
  const inLibrary = stats.data?.by_status?.completed;
  const unread = stats.data?.unread_count;
  const failed = stats.data?.by_status?.failed ?? 0;
  const groups = groupByMonth(rows);

  const topicList = facets.data?.topics ?? [];
  const channelList = facets.data?.channels ?? [];
  // The selected one stays in sight even when it is not among the first.
  const shown = <T,>(all: T[], open: boolean, isSelected: (item: T) => boolean) => {
    if (open) return all;
    const top = all.slice(0, TOP);
    const selected = all.find(isSelected);
    return selected && !top.includes(selected) ? [...top, selected] : top;
  };
  const topics = shown(topicList, allTopics, (t) => t.topic === filters.topic);
  const channels = shown(channelList, allChannels, (c) => c.channel === filters.channel);
  const languages = (facets.data?.languages ?? []).slice(0, 3);

  return (
    <div className="page library">
      <PageHead label={podcasts ? "Videos and podcasts · newest first" : "Videos · newest first"} title="Library">
        {inLibrary === undefined ? <Skel w={90} h={12} /> : <span className="is-mono">{inLibrary.toLocaleString()} in library</span>}
        {unread === undefined ? null : <span>{unread.toLocaleString()} unread</span>}
        {failed > 0 ? (
          <Link to={inboxPath("failed")} className="is-alert">
            <WarningIcon size={14} />
            {failed.toLocaleString()} failed, in the Inbox
          </Link>
        ) : null}
      </PageHead>

      <div role="region" aria-label="Active filters" className="lib-active">
        {chips.length > 0 ? (
          <>
            <span className="lib-active-lead">Filtered by</span>
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                className="lib-chip"
                aria-label={`Remove ${chip.kind.toLowerCase()} filter: ${chip.value}`}
                onClick={() => apply(withoutFilter(filters, chip.key))}
              >
                <span>{chip.kind}</span>
                <strong>{chip.value}</strong>
                <XIcon size={12} />
              </button>
            ))}
            <button type="button" className="lib-clear" onClick={() => setParams("")}>
              Clear all
            </button>
          </>
        ) : (
          <span className="lib-active-lead lib-active-hint">No filters. Pick a type, channel or topic to narrow the list.</span>
        )}
        {list.data ? (
          <span className="lib-count">
            {chips.length > 0 && inLibrary !== undefined
              ? `${total.toLocaleString()} of ${inLibrary.toLocaleString()}`
              : `${total.toLocaleString()} ${total === 1 ? "item" : "items"}`}{" "}
            · page {Math.min(filters.page, pages)} of {pages}
          </span>
        ) : null}
        <button
          type="button"
          className={`btn lib-filters-btn${filtersOpen ? " is-open" : ""}`}
          aria-expanded={filtersOpen}
          aria-controls="library-filters"
          onClick={() => setFiltersOpen((v) => !v)}
        >
          <SlidersIcon size={14} />
          Filters
        </button>
      </div>

      <div className="lib-cols">
        <aside id="library-filters" aria-label="Filters" className={`lib-rail${filtersOpen ? " is-open" : ""}`}>
          {podcasts ? (
            <div>
              <h2 className="label">Type</h2>
              <div role="group" aria-label="Type" className="seg">
                {TYPES.map((t) => (
                  <button key={t.key} type="button" aria-pressed={filters.type === t.key} onClick={() => set({ type: t.key })}>
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <h2 className="label">Read state</h2>
            <div role="group" aria-label="Read state" className="seg">
              {READ.map((r) => (
                <button key={r.key} type="button" aria-pressed={filters.read === r.key} onClick={() => set({ read: r.key })}>
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {facets.error ? <InlineError error={facets.error} onRetry={() => facets.refetch()} /> : null}

          {topicList.length > 0 ? (
            <div>
              <h2 className="label">Topics</h2>
              <ul className="lib-facets">
                {topics.map((t) => {
                  const on = t.topic === filters.topic;
                  return (
                    <li key={t.topic}>
                      <button type="button" aria-pressed={on} onClick={() => set({ topic: on ? "" : t.topic })}>
                        <span className="lib-facet-name">{t.topic}</span>
                        <span className="lib-facet-count">{t.count}</span>
                        {on ? <XIcon size={12} /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {topicList.length > TOP ? (
                <button type="button" className="lib-more" aria-expanded={allTopics} onClick={() => setAllTopics((v) => !v)}>
                  {allTopics ? "Fewer topics" : `All ${topicList.length.toLocaleString()} topics`}
                </button>
              ) : null}
            </div>
          ) : null}

          {channelList.length > 0 ? (
            <div>
              <h2 className="label">{podcasts ? "Channels and shows" : "Channels"}</h2>
              <ul className="lib-facets is-channels">
                {channels.map((c) => {
                  const on = c.channel === filters.channel;
                  return (
                    <li key={c.channel}>
                      <button type="button" aria-pressed={on} onClick={() => set({ channel: on ? "" : c.channel })}>
                        <span className="initial is-md" aria-hidden>
                          {c.channel.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="lib-facet-name">{c.channel}</span>
                        <span className="lib-facet-count">{c.count}</span>
                        {on ? <XIcon size={12} /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="lib-more-row">
                {channelList.length > TOP ? (
                  <button type="button" className="lib-more" aria-expanded={allChannels} onClick={() => setAllChannels((v) => !v)}>
                    {allChannels ? "Fewer channels" : `All ${channelList.length.toLocaleString()} channels`}
                  </button>
                ) : null}
                <Link to="/channels" className="lib-manage">
                  Manage subscriptions
                </Link>
              </div>
            </div>
          ) : null}

          <div>
            <h2 className="label">Added</h2>
            <div role="group" aria-label="Added" className="seg lib-seg-tight">
              {ADDED.map((a) => (
                <button key={a.key} type="button" aria-pressed={filters.added === a.key} onClick={() => set({ added: a.key })}>
                  {a.label}
                </button>
              ))}
            </div>
          </div>

          {languages.length > 1 || filters.lang ? (
            <div>
              <h2 className="label">Summary language</h2>
              <div role="group" aria-label="Summary language" className="seg lib-seg-tight">
                <button type="button" aria-pressed={filters.lang === ""} onClick={() => set({ lang: "" })}>
                  Any
                </button>
                {(languages.some((l) => l.language === filters.lang) || !filters.lang
                  ? languages
                  : [...languages, { language: filters.lang, count: 0 }]
                ).map((l) => (
                  <button key={l.language} type="button" aria-pressed={filters.lang === l.language} onClick={() => set({ lang: l.language })}>
                    {languageLabel(l.language)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </aside>

        <div className="lib-feed">
          {list.error ? <InlineError error={list.error} onRetry={() => list.refetch()} /> : null}

          {list.isLoading ? (
            <LibrarySkeleton />
          ) : rows.length === 0 && !list.error ? (
            chips.length > 0 ? (
              <Blank
                label="No match"
                title="Nothing matches these filters."
                actions={
                  <button type="button" className="btn" onClick={() => setParams("")}>
                    Clear filters
                  </button>
                }
              >
                No summary in the library carries this combination of type, read state, date, language, channel and topic.
              </Blank>
            ) : (
              <Blank
                label="Nothing here yet"
                title="No summaries yet."
                actions={
                  <Link to="/" className="btn">
                    Go to Today
                  </Link>
                }
              >
                A summary appears here once it is finished. What is still queued or failed is in the Inbox.
              </Blank>
            )
          ) : (
            <>
              {groups.map((group, i) => (
                <section key={group.key} className={i === 0 ? "lib-month is-first" : "lib-month"}>
                  <h2 className="rule-label">{monthHeading(group.at)}</h2>
                  {group.items.map((row) => (
                    <FeedRow key={row.id} row={row} library />
                  ))}
                </section>
              ))}
              {total > LIBRARY_PAGE_SIZE ? (
                <nav aria-label="Pages" className="lib-pager">
                  <span>
                    Page {Math.min(filters.page, pages)} of {pages} · {LIBRARY_PAGE_SIZE} per page
                  </span>
                  <button type="button" className="btn" disabled={filters.page <= 1} onClick={() => apply({ ...filters, page: filters.page - 1 })}>
                    Previous
                  </button>
                  <button type="button" className="btn" disabled={filters.page >= pages} onClick={() => apply({ ...filters, page: filters.page + 1 })}>
                    Next
                  </button>
                </nav>
              ) : null}
            </>
          )}

          <div className="lib-foot">
            {feed.data ? (
              <>
                <span className="label">Atom feed</span>
                <a href={feed.data.urls.videos}>Videos</a>
                {podcasts ? (
                  <>
                    <a href={feed.data.urls.podcasts}>Podcasts</a>
                    <a href={feed.data.urls.all}>All</a>
                  </>
                ) : null}
              </>
            ) : null}
            <span className="lib-foot-note">
              Queued, failed and caption-less items are in the <Link to="/inbox">Inbox</Link>.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* Loading paints the frame: the month label's rule and the rows' rules are
   there at once, each placeholder the height of the text it stands for. */
function LibrarySkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the library">
      <div aria-hidden className="lib-month is-first">
        <div className="rule-label">
          <Skel w={120} h={11} />
        </div>
        {[52, 64, 58].map((w) => (
          <div key={w} className="feed-row is-compact">
            <span className="thumb is-sm feed-row-art" style={{ background: "var(--fill)" }} />
            <div className="feed-row-text" style={{ gap: 9, paddingTop: 2 }}>
              <Skel w={`${w}%`} h={10} />
              <Skel w="92%" h={15} />
              <Skel w="100%" h={12} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
