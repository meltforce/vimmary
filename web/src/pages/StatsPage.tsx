import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { fetchStats, listVideos, retryAllFailed, type ContentSource, type DailyCount } from "../api.ts";
import { usePodcastsEnabled } from "../features.ts";
import PageHead from "../components/PageHead.tsx";
import { useShowToast } from "../components/Toast.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import { CheckIcon, WarningIcon } from "../components/icons.tsx";
import { InlineError } from "../components/states.tsx";
import { clock, shortDate, statusLabel } from "../display.ts";
import { busiestWeekday, compactCount, fillDays, hoursLabel } from "../stats.ts";
import "./stats.css";

type StatsScope = ContentSource | "all";

const SCOPES: { key: StatsScope; label: string }[] = [
  { key: "all", label: "Everything" },
  { key: "youtube", label: "Videos" },
  { key: "podcast", label: "Podcasts" },
];

/* Where the rows behind a figure are listed. Failed rows are triaged in the
   list's status filter until the Inbox takes them over, and a channel or
   topic opens the list filtered to it. */
const FAILED_PATH = "/inbox?view=failed";
const libraryPath = (key: "channel" | "topic", value: string) => `/library?${key}=${encodeURIComponent(value)}`;

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

/** The state is said by an icon and a word; colour only repeats it. */
function statusIcon(status: string): ReactNode {
  switch (status) {
    case "completed":
      return <CheckIcon size={15} />;
    case "failed":
      return <WarningIcon size={15} />;
    case "no_captions":
      return (
        <Glyph>
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <path d="M10 10.5a2 2 0 1 0 0 3M16 10.5a2 2 0 1 0 0 3" />
          <path d="M3 3l18 18" />
        </Glyph>
      );
    case "pending":
      return (
        <Glyph>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </Glyph>
      );
    default:
      return (
        <Glyph>
          <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
          <path d="M4 4v4h4" />
          <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
          <path d="M20 20v-4h-4" />
        </Glyph>
      );
  }
}

export default function StatsPage() {
  const queryClient = useQueryClient();
  const podcastsEnabled = usePodcastsEnabled();
  const showToast = useShowToast();
  const [scope, setScope] = useState<StatsScope>("all");

  // With cast2md off, count videos rather than everything. Podcast rows can
  // still exist from an earlier configuration, and counting them here while the
  // video list hides them would make the two pages disagree.
  const effectiveScope: StatsScope = podcastsEnabled ? scope : "youtube";

  const { data: stats, error, refetch, dataUpdatedAt } = useQuery({
    queryKey: ["stats", effectiveScope],
    queryFn: () => fetchStats(effectiveScope),
  });

  const failedCount = stats?.by_status?.failed ?? 0;

  const { data: failed } = useQuery({
    queryKey: ["videos", "failed", effectiveScope],
    queryFn: () => listVideos({ status: "failed", source: effectiveScope, limit: 20 }),
    enabled: failedCount > 0,
  });

  const retryAll = useMutation({
    mutationFn: retryAllFailed,
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["videos"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      showToast(`${r.retried} ${r.retried === 1 ? "video" : "videos"} queued for retry.`);
    },
    onError: (err) => showToast(`Retry failed: ${(err as Error).message}`),
  });

  const totalHours = (stats?.total_duration_seconds ?? 0) / 3600;
  // Reading a summary takes roughly 15% of the runtime, so ~85% is saved.
  const savedHours = totalHours * 0.85;
  const completed = stats?.by_status?.completed ?? 0;
  const completion =
    stats && stats.total_count > 0 ? Math.round((completed / stats.total_count) * 100) : 0;

  const asOf = dataUpdatedAt ? new Date(dataUpdatedAt).toISOString() : "";

  return (
    <div className="page stats">
      <PageHead label={asOf ? `Library · as of ${shortDate(asOf)}, ${clock(asOf)}` : "Library"} title="Stats">
        {podcastsEnabled ? (
          <div className="stats-scope">
            <div role="group" aria-label="Scope" className="seg">
              {SCOPES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={effectiveScope === s.key}
                  onClick={() => setScope(s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <span className="stats-scope-note">Everything counts videos and podcast episodes together.</span>
          </div>
        ) : null}
      </PageHead>

      {error ? (
        <InlineError error={error} onRetry={() => refetch()} />
      ) : (
        <>
          <dl className="stats-hero">
            <Figure label="Summaries" value={stats?.total_count.toLocaleString()} note="rows of every status" />
            <Figure
              label="Runtime"
              value={stats ? hoursLabel(totalHours) : undefined}
              unit="watched"
              note="summed over completed items"
            />
            <Figure
              label="Saved"
              value={stats ? hoursLabel(savedHours) : undefined}
              unit="vs 1×"
              note="a summary takes about 15% of the runtime to read"
            />
            <Figure label="Completed" value={stats ? `${completion}%` : undefined} note="done, of all rows" />
          </dl>

          {!stats ? (
            <div className="stats-loading" aria-busy="true" aria-label="Loading stats">
              <Skel w={160} h={20} />
              <span className="skel skel-block" style={{ height: 140, marginTop: 18 }} />
            </div>
          ) : (
            <>
              <DailySection daily={stats.daily_activity} />

              {Object.keys(stats.by_status).length > 0 ? (
                <section aria-labelledby="h-status" className="stats-section">
                  <SectionHead id="h-status" title="By status" note={`${stats.total_count.toLocaleString()} rows`} />
                  <table className="stats-table">
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: 180 }}>Status</th>
                        <th scope="col">Share</th>
                        <th scope="col" className="is-num" style={{ width: 90 }}>Count</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(stats.by_status)
                        .sort(([, a], [, b]) => b - a)
                        .map(([status, count]) => {
                          const isFailed = status === "failed";
                          const label = (
                            <>
                              {statusIcon(status)}
                              {statusLabel(status)}
                            </>
                          );
                          return (
                            <tr key={status}>
                              <td>
                                {isFailed ? (
                                  <Link to={FAILED_PATH} className="stats-status is-failed">
                                    {label}
                                  </Link>
                                ) : (
                                  <span className="stats-status">{label}</span>
                                )}
                              </td>
                              <td>
                                <Bar fraction={count / Math.max(stats.total_count, 1)} accent={isFailed} wide />
                              </td>
                              <td className="is-num" style={isFailed ? { fontWeight: 600 } : undefined}>
                                {count.toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </section>
              ) : null}

              {stats.by_channel.length > 0 || stats.top_topics.length > 0 ? (
                <div className="stats-pair">
                  {stats.by_channel.length > 0 ? (
                    <TopTable
                      id="h-channels"
                      title="Top channels"
                      column="Channel"
                      rows={stats.by_channel.map((c) => ({
                        name: c.channel,
                        count: c.count,
                        to: libraryPath("channel", c.channel),
                      }))}
                    />
                  ) : null}
                  {stats.top_topics.length > 0 ? (
                    <TopTable
                      id="h-topics"
                      title="Top topics"
                      column="Topic"
                      rows={stats.top_topics.map((t) => ({
                        name: t.topic,
                        count: t.count,
                        to: libraryPath("topic", t.topic),
                      }))}
                    />
                  ) : null}
                </div>
              ) : null}

              {failedCount > 0 ? (
                <section aria-labelledby="h-failed" className="stats-section">
                  <div className="stats-section-head is-split">
                    <div className="stats-section-head">
                      <h2 id="h-failed">
                        <WarningIcon size={18} />
                        Failed
                      </h2>
                      <span className="stats-note">{failedCount.toLocaleString()} · newest first</span>
                    </div>
                    <div className="stats-actions">
                      <Link to={FAILED_PATH}>Open in the Inbox</Link>
                      <button
                        type="button"
                        className="btn"
                        disabled={retryAll.isPending}
                        onClick={() => retryAll.mutate()}
                      >
                        <svg
                          width={14}
                          height={14}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2.2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden
                        >
                          <path d="M20 11a8 8 0 1 0-2.3 5.7" />
                          <path d="M20 4v7h-7" />
                        </svg>
                        {retryAll.isPending ? "Retrying…" : `Retry all ${failedCount} failed`}
                      </button>
                    </div>
                  </div>
                  {failed && failed.videos.length > 0 ? (
                    <table className="stats-table">
                      <thead>
                        <tr>
                          <th scope="col">Item</th>
                          <th scope="col" style={{ width: "38%" }}>Reason</th>
                          <th scope="col" className="is-num" style={{ width: 90 }}>Added</th>
                        </tr>
                      </thead>
                      <tbody>
                        {failed.videos.map((v) => (
                          <tr key={v.id}>
                            <td>
                              <Link
                                to={v.source === "podcast" ? `/podcast/${v.id}` : `/video/${v.id}`}
                                className="stats-item"
                              >
                                {v.title || v.youtube_id}
                              </Link>
                              <div className="stats-item-meta">
                                {[v.channel, v.source === "podcast" ? "Podcast" : "Video"].filter(Boolean).join(" · ")}
                              </div>
                            </td>
                            <td className="stats-reason">{v.error_message}</td>
                            <td className="is-num is-date">{shortDate(v.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : null}
                </section>
              ) : null}

              <p className="stats-foot">
                {stats.summary_tokens.summaries > 0 ? (
                  <>
                    The {stats.summary_tokens.summaries.toLocaleString()} stored{" "}
                    {stats.summary_tokens.summaries === 1 ? "summary" : "summaries"} took{" "}
                    <span data-testid="tokens-in">{compactCount(stats.summary_tokens.input)}</span> tokens in /{" "}
                    <span data-testid="tokens-out">{compactCount(stats.summary_tokens.output)}</span> out.{" "}
                  </>
                ) : null}
                {podcastsEnabled
                  ? null
                  : "Without cast2md the scope control is absent and every figure counts videos only."}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Figure({ label, value, unit, note }: { label: string; value?: string; unit?: string; note: string }) {
  return (
    <div>
      <dt className="label">{label}</dt>
      <dd className="stats-value">
        {value ?? <Skel w={92} h={36} />}
        {value && unit ? <span className="stats-unit"> {unit}</span> : null}
      </dd>
      <dd className="stats-figure-note">{note}</dd>
    </div>
  );
}

function SectionHead({ id, title, note }: { id: string; title: string; note?: string }) {
  return (
    <div className="stats-section-head">
      <h2 id={id}>{title}</h2>
      {note ? <span className="stats-note">{note}</span> : null}
    </div>
  );
}

/** Track in fill, bar in ink; the accent marks failure only. */
function Bar({ fraction, accent, wide }: { fraction: number; accent?: boolean; wide?: boolean }) {
  const pct = Math.max(0, Math.min(1, fraction)) * 100;
  return (
    <span className={wide ? "stats-bar is-capped" : "stats-bar"}>
      <span className={accent ? "is-accent" : undefined} style={{ width: `${pct}%` }} />
    </span>
  );
}

function TopTable({
  id,
  title,
  column,
  rows,
}: {
  id: string;
  title: string;
  column: string;
  rows: { name: string; count: number; to: string }[];
}) {
  const max = Math.max(rows[0]?.count ?? 1, 1);
  return (
    <section aria-labelledby={id}>
      <SectionHead id={id} title={title} note={`completed summaries · top ${rows.length}`} />
      <table className="stats-table is-compact">
        <thead>
          <tr>
            <th scope="col" style={{ width: "44%" }}>{column}</th>
            <th scope="col">Share</th>
            <th scope="col" className="is-num" style={{ width: 56 }}>n</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td>
                <Link to={r.to} className="stats-plain">
                  {r.name}
                </Link>
              </td>
              <td>
                <Bar fraction={r.count / max} />
              </td>
              <td className="is-num">{r.count.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/* No frame and no legend: an ink zero line, one grid line at the midpoint,
   mono axis labels. Thirty bars, one per day, empty days included. */
function DailySection({ daily }: { daily: DailyCount[] }) {
  const days = fillDays(daily, new Date());
  const total = days.reduce((n, d) => n + d.count, 0);
  const max = Math.max(...days.map((d) => d.count), 0);
  const peak = days.find((d) => d.count === max);
  const todayCount = days[days.length - 1].count;
  const day = (iso: string) => shortDate(`${iso}T12:00:00`);

  return (
    <section aria-labelledby="h-days" className="stats-section is-first">
      <SectionHead
        id="h-days"
        title="Last 30 days"
        note={total > 0 ? `${total.toLocaleString()} added · busiest ${busiestWeekday(days)}` : "nothing added"}
      />
      <div
        role="img"
        className="stats-chart"
        aria-label={
          total > 0 && peak
            ? `Items added per day from ${day(days[0].date)} to ${day(days[days.length - 1].date)}: ${total} in total, at most ${max} on ${day(peak.date)}, ${todayCount} today.`
            : "Nothing was added in the last 30 days."
        }
      >
        {days.map((d) => (
          <div
            key={d.date}
            title={`${day(d.date)}: ${d.count}`}
            style={{ height: max > 0 ? `${(d.count / max) * 100}%` : 0, minHeight: d.count > 0 ? 2 : 0 }}
          />
        ))}
      </div>
      <div className="stats-axis">
        <span>{day(days[0].date)}</span>
        <span>{max > 1 ? `midline ${max / 2} · max ${max}/day` : max === 1 ? "max 1/day" : "no additions"}</span>
        <span>Today</span>
      </div>
    </section>
  );
}
