import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  dismissAllInbox,
  dismissInboxItem,
  fetchStats,
  listChannels,
  listInbox,
  listVideos,
  retryAllFailed,
  retryVideo,
  summarizeInboxItem,
  transcribeAllNoCaptions,
  transcribeVideo,
  type ChannelSubscription,
  type InboxItem,
  type Video,
} from "../api.ts";
import ConfirmDialog from "../components/ConfirmDialog.tsx";
import PageHead from "../components/PageHead.tsx";
import Thumb from "../components/Thumb.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import { Blank, InlineError } from "../components/states.tsx";
import { useShowToast } from "../components/Toast.tsx";
import {
  CheckIcon,
  ClockIcon,
  CrossIcon,
  NoCaptionsIcon,
  PlayIcon,
  RetryIcon,
  RunningIcon,
  WarningIcon,
  WaveIcon,
} from "../components/icons.tsx";
import { clock, shortDate } from "../display.ts";
import { useInboxCount } from "../hooks/useInboxCount.ts";
import { formatMinutes, inboxPath, parseInboxView, plural, type InboxView } from "../inbox.ts";
import "./inbox.css";

/** Rows loaded at first and added by "Show more". */
const PAGE = 50;

const VIEWS: { key: InboxView; label: string; icon?: ReactNode }[] = [
  { key: "new", label: "New" },
  { key: "summarizing", label: "Summarizing", icon: <RunningIcon size={14} /> },
  { key: "failed", label: "Failed", icon: <WarningIcon size={14} /> },
  { key: "captions", label: "No captions", icon: <NoCaptionsIcon size={15} /> },
];

function dateTime(iso: string): string {
  return `${shortDate(iso)}, ${clock(iso)}`;
}

function typeLabel(v: Video): string {
  return v.source === "podcast" ? "Podcast" : "Video";
}

function readerPath(v: Video): string {
  return `/${v.source === "podcast" ? "podcast" : "video"}/${v.id}`;
}

function Dot() {
  return <span aria-hidden>·</span>;
}

/**
 * The Inbox is where things wait: videos from followed channels until they
 * are picked or dismissed (New), and whatever the pipeline is working on or
 * could not finish (Summarizing, Failed, No captions). The view is in
 * `?view=`, so Today's "8 failed" and a toast can link straight to one.
 */
export default function InboxPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const showToast = useShowToast();
  const [params, setParams] = useSearchParams();
  const [confirmDismissAll, setConfirmDismissAll] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const view = parseInboxView(params.get("view"));
  // The channel filter lives in the URL so reload and back keep it.
  const channelParam = parseInt(params.get("channel") ?? "", 10);
  const subscriptionId = Number.isNaN(channelParam) ? 0 : channelParam;

  useEffect(() => {
    document.title = "Inbox — vimmary";
    return () => {
      document.title = "vimmary";
    };
  }, []);

  // On a phone the switch scrolls sideways; the selected view is brought
  // into it, or a link to "No captions" would open with its tab off screen.
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [view]);

  // A view starts at its first page.
  useEffect(() => setLimit(PAGE), [view, subscriptionId]);

  const pickView = (next: InboxView) => setParams(next === "new" ? {} : { view: next });
  const pickChannel = (id: number) => setParams(id ? { channel: String(id) } : {}, { replace: true });

  const newCount = useInboxCount();
  const channels = useQuery({ queryKey: ["channels"], queryFn: listChannels });
  // Both sources: a failed episode waits here like a failed video. The list
  // endpoint and the stats default to videos only, so "all" is said each time.
  const stats = useQuery({
    queryKey: ["stats", "all"],
    queryFn: () => fetchStats("all"),
    refetchInterval: view === "summarizing" ? 3000 : 10000,
  });
  // Retry all restarts videos only; its count is theirs.
  const videoStats = useQuery({
    queryKey: ["stats", "youtube"],
    queryFn: () => fetchStats("youtube"),
    enabled: view === "failed",
  });

  const inbox = useQuery({
    queryKey: ["inbox", subscriptionId, limit],
    queryFn: () => listInbox({ subscriptionId: subscriptionId || undefined, limit }),
    enabled: view === "new",
  });

  const rows = useQuery({
    queryKey: ["videos", "inbox", view, limit],
    queryFn: async () => {
      if (view === "summarizing") {
        // The endpoint filters by one status; the running rows lead.
        const [running, queued] = await Promise.all([
          listVideos({ status: "processing", source: "all", limit }),
          listVideos({ status: "pending", source: "all", limit }),
        ]);
        return { videos: [...running.videos, ...queued.videos], total: running.total + queued.total };
      }
      const page = await listVideos({
        status: view === "failed" ? "failed" : "no_captions",
        source: "all",
        limit,
      });
      return { videos: page.videos, total: page.total };
    },
    enabled: view !== "new",
    refetchInterval: view === "summarizing" ? 3000 : false,
  });

  const invalidate = () => {
    for (const key of ["inbox", "channels", "videos", "stats"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const failed = (what: string) => (err: unknown) => showToast.error(what, (err as Error).message);

  const summarize = useMutation({
    mutationFn: (item: InboxItem) => summarizeInboxItem(item.id),
    onSuccess: (video, item) => {
      invalidate();
      showToast(`Queued: ${item.title || video.youtube_id}`, {
        label: "Open Summarizing",
        to: inboxPath("summarizing"),
      });
    },
    onError: failed("Not queued"),
  });

  const watch = useMutation({
    mutationFn: (item: InboxItem) => summarizeInboxItem(item.id),
    onSuccess: (video) => {
      invalidate();
      navigate(`/video/${video.id}`);
    },
    onError: failed("Not opened"),
  });

  const dismiss = useMutation({
    mutationFn: (item: InboxItem) => dismissInboxItem(item.id),
    onSuccess: invalidate,
    onError: failed("Not dismissed"),
  });

  const dismissAll = useMutation({
    mutationFn: dismissAllInbox,
    onSuccess: (r) => {
      setConfirmDismissAll(false);
      invalidate();
      showToast(`Dismissed ${plural(r.dismissed, "video")}.`);
    },
    onError: (err) => {
      setConfirmDismissAll(false);
      failed("Not dismissed")(err);
    },
  });

  const retry = useMutation({
    mutationFn: (v: Video) => retryVideo(v.id),
    onSuccess: (_, v) => {
      invalidate();
      showToast(`Queued again: ${v.title || v.youtube_id}`, {
        label: "Open Summarizing",
        to: inboxPath("summarizing"),
      });
    },
    onError: failed("Not retried"),
  });

  const transcribe = useMutation({
    mutationFn: (v: Video) => transcribeVideo(v.id),
    onSuccess: (_, v) => {
      invalidate();
      showToast(`Queued for Voxtral: ${v.title || v.youtube_id}`, {
        label: "Open Summarizing",
        to: inboxPath("summarizing"),
      });
    },
    onError: failed("Not transcribed"),
  });

  const retryAll = useMutation({
    mutationFn: retryAllFailed,
    onSuccess: (r) => {
      invalidate();
      showToast(`${plural(r.retried, "video")} queued for retry.`);
    },
    onError: failed("Not retried"),
  });

  const transcribeAll = useMutation({
    mutationFn: transcribeAllNoCaptions,
    onSuccess: (r) => {
      invalidate();
      showToast(`${plural(r.transcribing, "video")} queued for Voxtral.`);
    },
    onError: failed("Not transcribed"),
  });

  const busyItem = summarize.isPending
    ? summarize.variables?.id
    : watch.isPending
      ? watch.variables?.id
      : dismiss.isPending
        ? dismiss.variables?.id
        : undefined;
  const busyVideo = retry.isPending ? retry.variables?.id : transcribe.isPending ? transcribe.variables?.id : undefined;

  const byStatus = stats.data?.by_status ?? {};
  const counts: Record<InboxView, number | undefined> = {
    new: newCount,
    summarizing: stats.data ? (byStatus.pending ?? 0) + (byStatus.processing ?? 0) : undefined,
    failed: stats.data ? (byStatus.failed ?? 0) : undefined,
    captions: stats.data ? (byStatus.no_captions ?? 0) : undefined,
  };

  const followed = channels.data?.channels ?? [];
  const polled = followed
    .map((c) => c.last_polled_at)
    .filter((t): t is string => Boolean(t))
    .sort()
    .pop();
  const withNew = followed.filter((c) => c.new_count > 0);
  const allNew = followed.reduce((sum, c) => sum + c.new_count, 0);
  const total = inbox.data?.total ?? 0;

  return (
    <div className="page ibx">
      <PageHead label="Triage · queue · failures" title="Inbox">
        <span>Nothing is summarized until you pick it.</span>
        <span>Shorts are filtered out automatically.</span>
        {channels.data ? (
          <span className="is-mono">
            {plural(followed.length, "channel")}
            {polled ? ` · polled ${clock(polled)}` : ""}
          </span>
        ) : null}
      </PageHead>

      <div className="ibx-tabs">
        <div className="scroller">
          <div className="seg" role="group" aria-label="Inbox sections" ref={tabsRef}>
            {VIEWS.map((v) => (
              <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => pickView(v.key)}>
                {v.icon}
                {v.label}
                {counts[v.key] !== undefined ? <span className="ibx-count">{counts[v.key]}</span> : null}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="ibx-cols">
        <div className="ibx-main">
          {view === "new" ? (
            <section aria-label="New">
              <div className="ibx-head">
                <p>
                  {inbox.data
                    ? `${plural(total, "video")} from followed channels, newest first.`
                    : "Videos from followed channels, newest first."}
                </p>
                {/* The whole inbox, whatever channel is selected. */}
                {newCount > 0 ? (
                  <button type="button" className="btn" onClick={() => setConfirmDismissAll(true)}>
                    <CrossIcon size={14} />
                    Dismiss all {newCount}
                  </button>
                ) : null}
              </div>
              <p className="ibx-intro">
                New from followed channels. Nothing is summarized until you pick it; Shorts are filtered
                automatically.
              </p>
              {withNew.length > 1 ? (
                <div className="ibx-chips" role="group" aria-label="Channel">
                  <button type="button" aria-pressed={subscriptionId === 0} onClick={() => pickChannel(0)}>
                    All ({allNew})
                  </button>
                  {withNew.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={subscriptionId === c.id}
                      onClick={() => pickChannel(c.id)}
                    >
                      {c.title} ({c.new_count})
                    </button>
                  ))}
                </div>
              ) : null}

              {inbox.isLoading ? <RowSkeletons /> : null}
              {inbox.error ? <InlineError error={inbox.error} onRetry={() => inbox.refetch()} /> : null}
              {inbox.data && inbox.data.items.length === 0 ? (
                <NothingNew followed={followed.length} filtered={subscriptionId !== 0} />
              ) : null}

              <ul className="ibx-list">
                {inbox.data?.items.map((item) => (
                  <NewRow
                    key={item.id}
                    item={item}
                    busy={busyItem === item.id}
                    onSummarize={() => summarize.mutate(item)}
                    onWatch={() => watch.mutate(item)}
                    onDismiss={() => dismiss.mutate(item)}
                  />
                ))}
              </ul>
              {inbox.data && inbox.data.items.length < total ? (
                <ShowMore left={total - inbox.data.items.length} onClick={() => setLimit(limit + PAGE)} />
              ) : null}

              {newCount > 0 ? (
                <div className="ibx-foot">
                  <button type="button" className="btn" onClick={() => setConfirmDismissAll(true)}>
                    Dismiss all {newCount}
                  </button>
                  <p>Nothing is deleted from the channels; a dismissed video stops asking.</p>
                </div>
              ) : null}
            </section>
          ) : null}

          {view === "summarizing" ? (
            <section aria-label="Summarizing">
              <div className="ibx-head">
                <p>
                  {rows.data
                    ? `${rows.data.total.toLocaleString()} in progress. A finished summary moves to Today.`
                    : "A finished summary moves to Today."}
                </p>
                <span className="mono-note">updates every 3 s</span>
              </div>
              <p className="ibx-intro">
                {rows.data ? `${rows.data.total.toLocaleString()} in progress. ` : ""}
                Transcript fetches are spaced 10–45 s apart, so a long queue moves slowly on purpose. Each item
                enters Today when it is done.
              </p>
              <VideoRows
                query={rows}
                empty={
                  <Blank label="Queue" title="Nothing is being summarized.">
                    A video you add or pick from New appears here while its transcript is fetched and its
                    summary is written.
                  </Blank>
                }
                render={(v) => <QueueRow key={v.id} video={v} />}
              />
              <More rows={rows.data} onClick={() => setLimit(limit + PAGE)} />
            </section>
          ) : null}

          {view === "failed" ? (
            <section aria-label="Failed">
              <FailedHead
                total={rows.data?.total}
                videos={videoStats.data?.by_status.failed}
                busy={retryAll.isPending}
                onRetryAll={() => retryAll.mutate()}
              />
              <VideoRows
                query={rows}
                empty={
                  <Blank label="Failed" title="Nothing has failed.">
                    A summary that does not finish waits here with its error and a way to run it again.
                  </Blank>
                }
                render={(v) => (
                  <li key={v.id} className="ibx-row is-compact">
                    <ProblemBody video={v} state={<><WarningIcon size={13} />Failed</>} error={v.error_message} />
                    <div className="ibx-actions">
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Retry: ${v.title || v.youtube_id}`}
                        disabled={busyVideo === v.id}
                        onClick={() => retry.mutate(v)}
                      >
                        <RetryIcon size={14} />
                        Retry
                      </button>
                      {/* Voxtral reads a video's audio; an episode's transcript is cast2md's. */}
                      {v.source === "youtube" ? (
                        <button
                          type="button"
                          className="ibx-quiet"
                          title="Transcribe the audio with Voxtral"
                          aria-label={`Transcribe with Voxtral: ${v.title || v.youtube_id}`}
                          disabled={busyVideo === v.id}
                          onClick={() => transcribe.mutate(v)}
                        >
                          Voxtral
                        </button>
                      ) : null}
                    </div>
                  </li>
                )}
              />
              <More rows={rows.data} onClick={() => setLimit(limit + PAGE)} />
            </section>
          ) : null}

          {view === "captions" ? (
            <section aria-label="No captions">
              <div className="ibx-head">
                <p>
                  YouTube has no transcript for these. Voxtral transcribes the audio instead: one transcription
                  call per video, taking about as long as the video.
                </p>
                {rows.data && rows.data.total > 0 ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={transcribeAll.isPending}
                    onClick={() => transcribeAll.mutate()}
                  >
                    <WaveIcon size={14} />
                    Transcribe all {rows.data.total}
                  </button>
                ) : null}
              </div>
              <p className="ibx-intro">
                YouTube has no transcript for these. Voxtral can transcribe the audio instead; each costs a
                transcription call and takes about as long as the video.
              </p>
              {rows.data && rows.data.total > 0 ? (
                <div className="ibx-bulk">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={transcribeAll.isPending}
                    onClick={() => transcribeAll.mutate()}
                  >
                    <WaveIcon size={15} />
                    Transcribe all {rows.data.total} with Voxtral
                  </button>
                </div>
              ) : null}
              <VideoRows
                query={rows}
                empty={
                  <Blank label="No captions" title="Every video had a transcript.">
                    A video YouTube has no captions for waits here until Voxtral transcribes its audio.
                  </Blank>
                }
                render={(v) => (
                  <li key={v.id} className="ibx-row is-compact">
                    <ProblemBody video={v} state={<><NoCaptionsIcon size={14} />No captions</>} />
                    <div className="ibx-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        aria-label={`Transcribe with Voxtral: ${v.title || v.youtube_id}`}
                        disabled={busyVideo === v.id}
                        onClick={() => transcribe.mutate(v)}
                      >
                        Transcribe with Voxtral
                      </button>
                      <button
                        type="button"
                        className="btn is-second"
                        aria-label={`Retry: ${v.title || v.youtube_id}`}
                        disabled={busyVideo === v.id}
                        onClick={() => retry.mutate(v)}
                      >
                        Retry
                      </button>
                    </div>
                  </li>
                )}
              />
              <More rows={rows.data} onClick={() => setLimit(limit + PAGE)} />
            </section>
          ) : null}
        </div>

        <aside className="ibx-aside" aria-label="Inbox details">
          {view === "new" ? (
            <>
              <div>
                <h2 className="label">Channel</h2>
                <ChannelFilter
                  channels={withNew}
                  total={allNew}
                  selected={subscriptionId}
                  onPick={pickChannel}
                />
                <Link to="/channels" className="ibx-more-link">
                  Manage channels
                </Link>
              </div>
              <div>
                <h2 className="label">Actions</h2>
                <dl className="ibx-actions-dl">
                  <dt>Summarize</dt>
                  <dd>Queues it; the row moves to Summarizing.</dd>
                  <dt>Watch</dt>
                  <dd>Summarizes and opens the reader with the player.</dd>
                  <dt>Dismiss</dt>
                  <dd>Stops asking. Nothing is deleted.</dd>
                </dl>
              </div>
            </>
          ) : null}
          {view === "summarizing" ? (
            <div>
              <h2 className="label">How the queue runs</h2>
              <p>
                Videos and podcast episodes have separate workers, so a long episode does not hold up a video.
              </p>
              <p>
                YouTube requests are spaced 10 to 45 seconds apart depending on queue length. A long import
                that looks stalled is usually that spacing.
              </p>
            </div>
          ) : null}
          {view === "failed" ? (
            <div>
              <h2 className="label">Retrying</h2>
              <p>
                Retry runs the whole pipeline again. Voxtral skips YouTube's captions and transcribes the
                audio.
              </p>
              <p>
                An error naming an API key is fixed under <Link to="/settings">Settings</Link>; the key is
                read on the next attempt, without a restart.
              </p>
            </div>
          ) : null}
          {view === "captions" ? (
            <div>
              <h2 className="label">Voxtral</h2>
              <p>
                Mistral's audio model. It uses the Mistral key from <Link to="/settings">Settings</Link>.
                Transcribed videos go through Summarizing like any other.
              </p>
            </div>
          ) : null}
        </aside>
      </div>

      <ConfirmDialog
        open={confirmDismissAll}
        title="Dismiss everything?"
        body={`${newCount} ${newCount === 1 ? "video leaves" : "videos leave"} the inbox. Nothing is deleted from the channels — a dismissed video just stops asking.`}
        confirmLabel="Dismiss all"
        busy={dismissAll.isPending}
        onConfirm={() => dismissAll.mutate()}
        onCancel={() => setConfirmDismissAll(false)}
      />
    </div>
  );
}

function NewRow({
  item,
  busy,
  onSummarize,
  onWatch,
  onDismiss,
}: {
  item: InboxItem;
  busy: boolean;
  onSummarize: () => void;
  onWatch: () => void;
  onDismiss: () => void;
}) {
  const title = item.title || item.youtube_id;
  const queued = item.state === "queued";
  return (
    <li className="ibx-row">
      <div className="ibx-item">
        <Thumb small source="youtube" src={`https://i.ytimg.com/vi/${item.youtube_id}/hqdefault.jpg`} label={`Still from ${title}`} />
        <div className="ibx-body">
          <div className="ibx-meta">
            <strong>{item.channel_title}</strong>
            <span className="ibx-wide">· Video</span>
            {item.published_at ? (
              <span>
                · <span className="ibx-wide">published {dateTime(item.published_at)}</span>
                <span className="ibx-narrow">{shortDate(item.published_at)}</span>
              </span>
            ) : null}
            {/* A word and an outline, and the row keeps full contrast: dimming
                a queued row takes its metadata below AA. */}
            {queued ? (
              <span className="status">
                <ClockIcon size={11} />
                queued
              </span>
            ) : null}
          </div>
          <h3 className="ibx-title">{title}</h3>
        </div>
      </div>
      <div className="ibx-actions">
        {queued ? (
          <button type="button" className="btn ibx-queued" disabled>
            Queued
          </button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={onSummarize}>
            Summarize
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          title={queued ? "Open the queued summary" : "Summarize and open the player"}
          aria-label={`Watch: ${title}`}
          onClick={onWatch}
        >
          <span className="ibx-narrow">
            <PlayIcon />
          </span>
          Watch
        </button>
        <button type="button" className="ibx-quiet" disabled={busy} aria-label={`Dismiss: ${title}`} onClick={onDismiss}>
          <CrossIcon size={14} />
          Dismiss
        </button>
      </div>
    </li>
  );
}

/** A row the pipeline is working on. A queued video has no title yet. */
function QueueRow({ video }: { video: Video }) {
  const running = video.status === "processing";
  const untitled = !video.title;
  return (
    <li className="ibx-row">
      <Link to={readerPath(video)} className="ibx-item">
        <Thumb
          small
          source={video.source}
          src={untitled ? undefined : video.thumbnail_url}
          label={video.title ? `Artwork of ${video.title}` : "No artwork yet"}
          className={untitled ? "is-empty" : undefined}
        />
        <div className="ibx-body">
          <div className="ibx-meta">
            <span className="ibx-state">
              {running ? <RunningIcon size={13} /> : <ClockIcon size={13} />}
              {running ? "Summarizing" : "Queued"}
            </span>
            {video.channel ? (
              <>
                <Dot />
                <strong>{video.channel}</strong>
              </>
            ) : null}
            <Dot />
            <span>{typeLabel(video)}</span>
            {video.source === "podcast" && video.duration_seconds ? (
              <>
                <Dot />
                <span>{formatMinutes(video.duration_seconds)}</span>
              </>
            ) : null}
            <Dot />
            <span>{running ? `since ${clock(video.updated_at)}` : `added ${clock(video.created_at)}`}</span>
          </div>
          {untitled ? (
            <>
              <h3 className="ibx-title is-id">{video.youtube_id || video.external_id}</h3>
              <p className="ibx-sub">The title follows once the video's metadata is in.</p>
            </>
          ) : (
            <h3 className="ibx-title">{video.title}</h3>
          )}
        </div>
      </Link>
    </li>
  );
}

/** Thumbnail, state, title and the recorded error of a row that needs a hand. */
function ProblemBody({ video, state, error }: { video: Video; state: ReactNode; error?: string }) {
  const title = video.title || video.youtube_id || video.external_id;
  return (
    <div className="ibx-item">
      <Thumb small source={video.source} src={video.thumbnail_url} label={`Artwork of ${title}`} durationSeconds={video.duration_seconds} />
      <div className="ibx-body">
        <div className="ibx-meta">
          <span className="ibx-state">{state}</span>
          {video.channel ? (
            <>
              <Dot />
              <strong>{video.channel}</strong>
            </>
          ) : null}
          <Dot />
          <span>{typeLabel(video)}</span>
          <Dot />
          <span>{dateTime(video.updated_at)}</span>
        </div>
        <Link to={readerPath(video)} className="ibx-title">
          {title}
        </Link>
        {/* The message as the server recorded it. */}
        {error ? <p className="ibx-error">{error}</p> : null}
      </div>
    </div>
  );
}

function FailedHead({
  total,
  videos,
  busy,
  onRetryAll,
}: {
  total?: number;
  /** Failed videos, without episodes: what Retry all restarts. */
  videos?: number;
  busy: boolean;
  onRetryAll: () => void;
}) {
  const episodes = total !== undefined && videos !== undefined ? total - videos : 0;
  const button = (primary: boolean) =>
    videos && videos > 0 ? (
      <button type="button" className={primary ? "btn btn-primary" : "btn"} disabled={busy} onClick={onRetryAll}>
        <RetryIcon size={14} />
        Retry all {plural(videos, "video")}
      </button>
    ) : null;
  return (
    <>
      <div className="ibx-head">
        <p>
          {total !== undefined ? `${total.toLocaleString()} failed. ` : ""}Each error is shown as it was
          recorded.
        </p>
        <div className="side">
          {episodes > 0 ? <span className="mono-note">podcast episodes retry one at a time</span> : null}
          {button(false)}
        </div>
      </div>
      <p className="ibx-intro">These summaries did not finish. Each shows its error as recorded.</p>
      {/* On a phone the bulk action is the full-width button under the intro. */}
      {videos && videos > 0 ? <div className="ibx-bulk">{button(true)}</div> : null}
    </>
  );
}

function VideoRows({
  query,
  empty,
  render,
}: {
  query: { isLoading: boolean; error: unknown; data?: { videos: Video[] }; refetch: () => unknown };
  empty: ReactNode;
  render: (v: Video) => ReactNode;
}) {
  if (query.isLoading) return <RowSkeletons />;
  // A failed refresh keeps the rows that were loaded; only a first load that
  // fails has nothing to show but the error.
  if (query.error && !query.data) return <InlineError error={query.error} onRetry={() => query.refetch()} />;
  if (query.data && query.data.videos.length === 0) return <>{empty}</>;
  return <ul className="ibx-list">{query.data?.videos.map(render)}</ul>;
}

function More({ rows, onClick }: { rows?: { videos: Video[]; total: number }; onClick: () => void }) {
  if (!rows || rows.videos.length >= rows.total) return null;
  return <ShowMore left={rows.total - rows.videos.length} onClick={onClick} />;
}

function ShowMore({ left, onClick }: { left: number; onClick: () => void }) {
  return (
    <div className="ibx-more">
      <button type="button" className="btn" onClick={onClick}>
        Show {Math.min(left, PAGE)} more
      </button>
    </div>
  );
}

function ChannelFilter({
  channels,
  total,
  selected,
  onPick,
}: {
  channels: ChannelSubscription[];
  total: number;
  selected: number;
  onPick: (id: number) => void;
}) {
  return (
    <ul className="ibx-channels">
      <li>
        <button type="button" aria-pressed={selected === 0} onClick={() => onPick(0)}>
          <span className="name">All channels</span>
          <span className="n">{total}</span>
        </button>
      </li>
      {channels.map((c) => (
        <li key={c.id}>
          <button type="button" aria-pressed={selected === c.id} onClick={() => onPick(c.id)}>
            <span className="ibx-avatar" aria-hidden>
              {c.thumbnail_url ? <img src={c.thumbnail_url} alt="" loading="lazy" /> : c.title.charAt(0).toUpperCase()}
            </span>
            <span className="name">{c.title}</span>
            <span className="n">{c.new_count}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function NothingNew({ followed, filtered }: { followed: number; filtered: boolean }) {
  if (followed === 0) {
    return (
      <div className="blank ibx-blank">
        <div className="label">Nothing to triage</div>
        <h3>You are not following any channels yet.</h3>
        <p className="lede">Follow a channel and its new videos land here. Nothing is summarized until you pick it.</p>
        <div className="actions">
          <Link to="/channels" className="btn">
            Follow a channel
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="blank ibx-blank">
      <div className="label">
        <CheckIcon size={14} />
        Nothing to triage
      </div>
      <h3>{filtered ? "No new videos from this channel." : "No new videos from your channels."}</h3>
      <p className="lede">
        New videos from the {plural(followed, "channel")} you follow land here. Nothing is summarized until
        you pick it; Shorts are filtered out.
      </p>
      <div className="actions">
        <Link to="/" className="btn">
          Back to Today
        </Link>
        <Link to="/channels" className="ibx-more-link" style={{ margin: 0, alignSelf: "center", padding: "0 4px" }}>
          Follow more channels
        </Link>
      </div>
    </div>
  );
}

/** Loading paints the frame: three rows of placeholders the size of a row. */
function RowSkeletons() {
  return (
    <div aria-busy="true" aria-label="Loading">
      {[0, 1, 2].map((i) => (
        <div key={i} className="ibx-skel" aria-hidden>
          <Skel w={168} h={95} />
          <div>
            <Skel w="45%" h={10} />
            <Skel w={`${90 - i * 12}%`} h={16} />
          </div>
        </div>
      ))}
    </div>
  );
}
