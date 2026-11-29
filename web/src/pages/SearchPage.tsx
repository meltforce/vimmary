import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getVideoPassages, search, type Passage, type SearchItem } from "../api.ts";
import { readerPath } from "../components/FeedRow.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import PageHead from "../components/PageHead.tsx";
import Thumb from "../components/Thumb.tsx";
import { Blank, InlineError } from "../components/states.tsx";
import { LinesIcon, MagnifierIcon, PlayIcon, SlidersIcon, WarningIcon, WaveIcon, XIcon } from "../components/icons.tsx";
import { shortDate } from "../display.ts";
import { usePodcastsEnabled } from "../features.ts";
import {
  libraryPath,
  matchLine,
  parseSearchFilters,
  passageAction,
  passageLabel,
  searchPath,
  type SearchFilters,
  type SearchSort,
  type Where,
} from "../library.ts";
import { formatClock, formatLength } from "../reader.ts";
import { sourceOf, type FeedType } from "../today.ts";
import "./library.css";
import "./search.css";

/** Results per load, and passages per result before "N more". */
const PAGE = 5;
const PASSAGES = 4;

const WHERE: { key: Where; label: string }[] = [
  { key: "all", label: "All" },
  { key: "summary", label: "Summary" },
  { key: "transcript", label: "Transcript" },
];
const TYPES: { key: FeedType; label: string }[] = [
  { key: "all", label: "All" },
  { key: "videos", label: "Videos" },
  { key: "podcasts", label: "Podcasts" },
];
const SORT: { key: SearchSort; label: string }[] = [
  { key: "relevance", label: "Relevance" },
  { key: "newest", label: "Newest" },
];

export default function SearchPage() {
  const podcasts = usePodcastsEnabled();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const filters = parseSearchFilters(params, podcasts);
  const { q } = filters;
  const [limit, setLimit] = useState(PAGE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draft, setDraft] = useState(q);

  // A new query or filter starts again at the first results.
  const signature = searchPath(filters, podcasts);
  useEffect(() => setLimit(PAGE), [signature]);
  useEffect(() => setDraft(q), [q]);

  useEffect(() => {
    document.title = q ? `“${q}” — vimmary` : "Search — vimmary";
    return () => {
      document.title = "vimmary";
    };
  }, [q]);

  const result = useQuery({
    queryKey: ["search", q, filters.where, filters.type, filters.sort, filters.channel, limit],
    queryFn: () =>
      search(q, {
        // Search covers both sources unless the type filter narrows it.
        source: podcasts ? sourceOf(filters.type) : "youtube",
        limit,
        passages: PASSAGES,
        where: filters.where,
        sort: filters.sort,
        channel: filters.channel || undefined,
      }),
    enabled: q !== "",
    placeholderData: keepPreviousData,
  });

  const go = (patch: Partial<SearchFilters>) => navigate(searchPath({ ...filters, ...patch }, podcasts));
  const data = q ? result.data : undefined;
  const narrowed: { label: string; clear: Partial<SearchFilters> }[] = [];
  if (filters.where !== "all") narrowed.push({ label: filters.where === "summary" ? "In summaries" : "In transcripts", clear: { where: "all" } });
  if (podcasts && filters.type !== "all") narrowed.push({ label: filters.type === "videos" ? "Videos" : "Podcasts", clear: { type: "all" } });
  if (filters.channel) narrowed.push({ label: filters.channel, clear: { channel: "" } });

  const field = (
    <form
      role="search"
      aria-label="Search the library"
      className={q && (data?.count ?? 1) > 0 ? "search-field is-narrow-only" : "search-field"}
      onSubmit={(e) => {
        e.preventDefault();
        const next = draft.trim();
        if (next) go({ q: next });
      }}
    >
      <label>
        <MagnifierIcon size={18} />
        <span className="sr-only">Search the library</span>
        <input
          type="search"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Search summaries and transcripts"
          autoFocus={q === ""}
        />
      </label>
    </form>
  );

  if (!q) {
    return (
      <div className="page search-page">
        <PageHead label="Search · summaries and transcripts" title="Search" />
        {field}
        <Blank
          label="Search"
          title="What are you looking for?"
          actions={
            <Link to="/library" className="btn">
              Browse the library
            </Link>
          }
        >
          Keyword search reads titles, channels, topics, summaries and transcripts; search by meaning compares your words with
          each summary.
        </Blank>
      </div>
    );
  }

  const remaining = data ? Math.max(0, data.total_items - data.count) : 0;

  return (
    <div className="page search-page">
      <PageHead label="Search · summaries and transcripts" title={`“${q}”`}>
        {data ? (
          <>
            <strong>
              {data.total_items.toLocaleString()} {data.total_items === 1 ? "item" : "items"} · {data.passages_total.toLocaleString()}{" "}
              {data.passages_total === 1 ? "mention" : "mentions"}
            </strong>
            <span>
              {data.by_keyword.toLocaleString()} by keyword, {data.by_meaning.toLocaleString()} by meaning
            </span>
          </>
        ) : result.isLoading ? (
          <Skel w={180} h={12} />
        ) : null}
        <Link to="/library">Clear search</Link>
      </PageHead>

      {field}

      {data?.warnings?.map((w) => (
        <div key={w} className="notice search-warning" role="status">
          <WarningIcon />
          <span>{w}</span>
        </div>
      ))}

      <div className="lib-cols search-cols">
        <aside aria-label="Search filters" className={`lib-rail search-rail${filtersOpen ? " is-open" : ""}`} id="search-filters">
          {data?.term ? <TermCard term={data.term} byMeaning={data.by_meaning} podcasts={podcasts} /> : null}

          <div>
            <h2 className="label">Matched in</h2>
            <div role="group" aria-label="Matched in" className="seg lib-seg-tight">
              {WHERE.map((w) => (
                <button key={w.key} type="button" aria-pressed={filters.where === w.key} onClick={() => go({ where: w.key })}>
                  {w.label}
                </button>
              ))}
            </div>
          </div>
          {podcasts ? (
            <div>
              <h2 className="label">Type</h2>
              <div role="group" aria-label="Type" className="seg">
                {TYPES.map((t) => (
                  <button key={t.key} type="button" aria-pressed={filters.type === t.key} onClick={() => go({ type: t.key })}>
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div>
            <h2 className="label">Order</h2>
            <div role="group" aria-label="Order" className="seg">
              {SORT.map((s) => (
                <button key={s.key} type="button" aria-pressed={filters.sort === s.key} onClick={() => go({ sort: s.key })}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          {data && data.channels.length > 0 ? (
            <div>
              <h2 className="label">Channels in the results</h2>
              <ul className="lib-facets is-channels">
                {data.channels.slice(0, 8).map((c) => {
                  const on = c.channel === filters.channel;
                  return (
                    <li key={c.channel}>
                      <button type="button" aria-pressed={on} onClick={() => go({ channel: on ? "" : c.channel })}>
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
            </div>
          ) : null}
          <p className="search-how">
            Keyword search reads titles, channels, topics, summaries and transcripts. Search by meaning compares the query with
            each summary, so its hits can contain no exact passage.
          </p>
        </aside>

        <div className="lib-feed">
          <div className="search-bar">
            {narrowed.map((n) => (
              <button key={n.label} type="button" className="lib-chip" aria-label={`Remove filter: ${n.label}`} onClick={() => go(n.clear)}>
                <strong>{n.label}</strong>
                <XIcon size={12} />
              </button>
            ))}
            <button
              type="button"
              className={`btn lib-filters-btn${filtersOpen ? " is-open" : ""}`}
              aria-expanded={filtersOpen}
              aria-controls="search-filters"
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <SlidersIcon size={14} />
              Filters
            </button>
          </div>

          {result.error ? <InlineError error={result.error} onRetry={() => result.refetch()} /> : null}

          {result.isLoading ? (
            <SearchSkeleton />
          ) : data && data.count === 0 ? (
            <Blank
              label="No match"
              title={`Nothing matches “${q}”.`}
              actions={
                <>
                  {narrowed.length > 0 ? (
                    <button type="button" className="btn" onClick={() => go({ where: "all", type: "all", channel: "" })}>
                      Clear filters
                    </button>
                  ) : null}
                  <Link to="/library" className="search-browse">
                    Browse the library
                  </Link>
                </>
              }
            >
              Search reads summaries, transcripts and their embeddings.{" "}
              {narrowed.length > 0
                ? `${narrowed.length === 1 ? "One filter narrows" : `${narrowed.length} filters narrow`} it; a shorter phrase usually helps more than a longer one.`
                : "A shorter phrase usually helps more than a longer one."}
            </Blank>
          ) : data ? (
            <>
              {data.results.map((item) => (
                <Result key={item.id} item={item} query={q} where={filters.where} />
              ))}
              <div className="search-more">
                <span>
                  {data.count} of {data.total_items} {data.total_items === 1 ? "item" : "items"}
                </span>
                {data.has_more ? (
                  <button type="button" className="btn" disabled={result.isFetching} onClick={() => setLimit((n) => n + 10)}>
                    Show {Math.min(10, remaining) || 10} more items
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function TermCard({
  term,
  byMeaning,
  podcasts,
}: {
  term: NonNullable<Awaited<ReturnType<typeof search>>["term"]>;
  byMeaning: number;
  podcasts: boolean;
}) {
  const count = (c: { items: number; occurrences: number }) =>
    `${c.items.toLocaleString()} ${c.items === 1 ? "item" : "items"} · ${c.occurrences.toLocaleString()}`;
  return (
    <section aria-labelledby="term-title" className="term-card">
      <div className="label">In your library</div>
      <h2 id="term-title">{term.term}</h2>
      <dl>
        <dt>In summaries</dt>
        <dd>{count(term.in_summaries)}</dd>
        <dt>In transcripts</dt>
        <dd>{count(term.in_transcripts)}</dd>
        <dt>By meaning only</dt>
        <dd>
          {byMeaning.toLocaleString()} {byMeaning === 1 ? "item" : "items"}
        </dd>
        {term.first_seen ? (
          <>
            <dt>First seen</dt>
            <dd>{new Date(term.first_seen).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</dd>
          </>
        ) : null}
        {term.most_from ? (
          <>
            <dt>Most from</dt>
            <dd>
              {term.most_from.channel} · {term.most_from.count}
            </dd>
          </>
        ) : null}
      </dl>
      {term.topics.length > 0 ? (
        <>
          <div className="label term-topics-label">Topics of the matches</div>
          <ul className="term-topics">
            {term.topics.map((t) => (
              <li key={t.topic}>
                <Link to={libraryPath({ topic: t.topic, type: podcasts ? "all" : undefined })}>
                  <span>{t.topic}</span>
                  <span>{t.count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** One found row with the places the query stands in it. */
function Result({ item, query, where }: { item: SearchItem; query: string; where: Where }) {
  const [open, setOpen] = useState(false);
  const isPodcast = item.source === "podcast";
  const path = readerPath(item);
  const first = item.passages ?? [];
  const more = Math.max(0, item.passage_count - first.length);

  const all = useQuery({
    queryKey: ["video-passages", item.id, query, where],
    queryFn: () => getVideoPassages(item.id, query, where),
    enabled: open,
    staleTime: Infinity,
  });
  const passages = open && all.data ? all.data.passages : first;

  const meta = [isPodcast ? "Podcast" : "Video"];
  if (isPodcast && item.duration_seconds) meta.push(formatLength(item.duration_seconds));
  meta.push(shortDate(item.created_at));

  return (
    <article className="hit">
      <div className="hit-head">
        <Thumb
          className="hit-art"
          source={item.source}
          src={item.thumbnail_url}
          label={isPodcast ? "Podcast cover" : "Video thumbnail"}
          durationSeconds={isPodcast ? undefined : item.duration_seconds}
          small
        />
        <div className="hit-text">
          <div className="hit-meta">
            <span>
              <span className="feed-channel">{item.channel || "Unknown channel"}</span> · {meta.join(" · ")}
            </span>
            <span className="hit-where">
              {item.matched_in === "none" && item.match_type === "semantic" ? <WaveIcon size={12} /> : null}
              {/* Under a Matched-in filter the answer covers one place only,
                  so "only" would claim more than was looked at. */}
              {where === "all" ? matchLine(item) : matchLine(item).replace("transcript only", "transcript")}
            </span>
          </div>
          <h2>
            <Link to={path}>{item.title || item.youtube_id || "Untitled"}</Link>
          </h2>
          {item.matched_in === "transcript" && where === "all" ? (
            <p className="hit-note">
              The summary does not use the word; the {isPodcast ? "episode" : "video"} says it at these points.
            </p>
          ) : null}
        </div>
      </div>

      {passages.length > 0 ? (
        <ol className="hit-passages">
          {passages.map((p, i) => (
            <PassageRow key={i} passage={p} path={path} />
          ))}
        </ol>
      ) : null}
      {all.error ? <InlineError error={all.error} onRetry={() => all.refetch()} /> : null}
      {more > 0 ? (
        <button type="button" className="lib-more hit-more" aria-expanded={open} disabled={all.isFetching} onClick={() => setOpen((v) => !v)}>
          {open ? "Fewer passages" : `${more} more ${more === 1 ? "passage" : "passages"} in this ${isPodcast ? "episode" : "video"}`}
        </button>
      ) : null}
    </article>
  );
}

function PassageRow({ passage, path }: { passage: Passage; path: string }) {
  const timed = passage.timestamp !== null;
  const quote = passage.kind === "transcript";
  const lead = passage.ellipsis === "start" || passage.ellipsis === "both" ? "… " : "";
  const tail = passage.ellipsis === "end" || passage.ellipsis === "both" ? " …" : "";
  return (
    <li>
      <div className="hit-jump">
        <Link
          to={timed ? `${path}?watch=1&t=${passage.timestamp}` : path}
          className={timed ? "ts" : "ts is-read"}
          aria-label={passageAction(passage, formatClock)}
        >
          {timed ? <PlayIcon /> : <LinesIcon size={12} />}
          {timed ? formatClock(passage.timestamp!) : "Read"}
        </Link>
      </div>
      <div className="hit-passage">
        <div className="hit-label">{passageLabel(passage)}</div>
        <p>
          {quote ? "“" : ""}
          {lead}
          {passage.parts.map((part, i) => (part.match ? <mark key={i}>{part.text}</mark> : part.text))}
          {tail}
          {quote ? "”" : ""}
        </p>
      </div>
    </li>
  );
}

/* Loading paints the frame: the rules between results are there at once. */
function SearchSkeleton() {
  return (
    <div aria-busy="true" aria-label="Searching">
      <div aria-hidden>
        {[70, 55].map((w) => (
          <div key={w} className="hit">
            <div className="hit-head">
              <span className="thumb is-sm hit-art" style={{ background: "var(--fill)" }} />
              <div className="hit-text" style={{ gap: 9 }}>
                <Skel w="40%" h={10} />
                <Skel w={`${w}%`} h={17} />
              </div>
            </div>
            <div style={{ marginTop: 20 }}>
              <Skel w="100%" h={13} />
            </div>
            <div style={{ marginTop: 8 }}>
              <Skel w="80%" h={13} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
