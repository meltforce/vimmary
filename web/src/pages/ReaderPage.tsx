import { useEffect, useMemo, useRef, useState } from "react";
import { libraryPath } from "../library.ts";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import {
  deleteVideo,
  ensureSummary,
  fetchKarakeepStatus,
  fetchProviders,
  fetchSummaryPrompts,
  getSummary,
  getTranscriptMarkdown,
  getVideo,
  markRead,
  resummarizeVideo,
  retryVideo,
  summaryPdfUrl,
  transcribeVideo,
  transcriptMarkdownUrl,
  type Depth,
  type DepthState,
  type SummaryView,
  type VideoDetail,
} from "../api.ts";
import ConfirmDialog from "../components/ConfirmDialog.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import Thumb from "../components/Thumb.tsx";
import RailPlayer, { type SeekRequest } from "../components/RailPlayer.tsx";
import { useShowToast } from "../components/Toast.tsx";
import { Failed } from "../components/states.tsx";
import {
  ArrowRightIcon,
  BookmarkIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ClockIcon,
  CopyIcon,
  DashedPlusIcon,
  DotsIcon,
  DownloadIcon,
  ExternalIcon,
  LinesIcon,
  NoCaptionsIcon,
  PauseBarsIcon,
  PlayIcon,
  RedoIcon,
  SlidersIcon,
  SparkleIcon,
  TrashIcon,
} from "../components/icons.tsx";
import { assistantLabel, assistantTargets, handoff, handoffHeading, useAssistant, type AssistantTarget } from "../assistant.ts";
import { useDismiss } from "../hooks/useDismiss.ts";
import { useMenuKeys } from "../hooks/useMenuKeys.ts";
import { isInFlight, shortDate } from "../display.ts";
import type { TimedChapter } from "../transcript.ts";
import {
  DEPTHS,
  DEPTH_LABEL,
  chapterId,
  countWords,
  currentChapter,
  formatClock,
  formatLength,
  generationLine,
  generationProgress,
  lengthHint,
  keepsProse,
  levelOf,
  parseBlocks,
  parseInline,
  parseLegacyKeyPoint,
} from "../reader.ts";
import "./reader.css";

/** The topics shown before "+N" reveals the rest. */
const TOPICS_SHOWN = 3;

/** Bold and code inside a summary field. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((part, i) =>
        part.strong ? <strong key={i}>{part.text}</strong> : part.code ? <code key={i}>{part.text}</code> : part.text,
      )}
    </>
  );
}

/** `Nov 26, 2026` */
function longDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** `JW` for Jana Weber: what stands in for a face. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0][0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}

function markdownOf(video: VideoDetail, view: SummaryView | undefined): string {
  const lines = [`# ${video.title}`, "", `Channel: ${video.channel}`, `Date: ${new Date(video.created_at).toLocaleDateString()}`, ""];
  if (view) lines.push(view.text, "");
  const topics = video.metadata?.topics ?? [];
  if (topics.length) lines.push("## Topics", "", topics.join(", "), "");
  return lines.join("\n");
}

export default function ReaderPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const showToast = useShowToast();
  const [params, setParams] = useSearchParams();

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  // The depth the reader picked while it was not stored yet; it opens by
  // itself once it is.
  const [wanted, setWanted] = useState<Depth | null>(null);
  // What the player was last asked to jump to, and the chapter it is in.
  const [seek, setSeek] = useState<SeekRequest | null>(null);
  const [playingChapter, setPlayingChapter] = useState(-1);

  const { data: providers } = useQuery({ queryKey: ["providers"], queryFn: fetchProviders });
  const { data: karakeep } = useQuery({ queryKey: ["settings", "karakeep"], queryFn: fetchKarakeepStatus });

  const { data: video, isLoading, error } = useQuery({
    queryKey: ["video", id],
    queryFn: () => getVideo(id!),
    enabled: !!id,
    // The page updates itself while the row is in the queue or a depth is
    // being written.
    refetchInterval: (q) => {
      const v = q.state.data;
      if (!v) return false;
      return isInFlight(v.status) || v.depths.some((d) => d.state === "generating") ? 2000 : false;
    },
  });

  const stateOf = (depth: Depth): DepthState["state"] =>
    video?.depths.find((d) => d.depth === depth)?.state ?? "missing";

  const requested = params.get("depth") as Depth | null;
  const selected: Depth =
    video && requested && DEPTHS.includes(requested) && stateOf(requested) === "stored" ? requested : (video?.depth ?? "medium");

  const otherDepth = useQuery({
    queryKey: ["video-summary", id, selected],
    queryFn: () => getSummary(id!, selected),
    enabled: !!video && selected !== video.depth,
    staleTime: Infinity,
  });
  const view: SummaryView | undefined = video && selected === video.depth ? video.structured : otherDepth.data;

  const selectDepth = (depth: Depth) => {
    const next = new URLSearchParams(params);
    if (video && depth === video.depth) next.delete("depth");
    else next.set("depth", depth);
    setParams(next, { replace: true });
  };

  // The picked depth has been written: open it.
  const wantedState = wanted ? stateOf(wanted) : null;
  useEffect(() => {
    if (!wanted || !wantedState) return;
    if (wantedState === "stored") {
      selectDepth(wanted);
      setWanted(null);
    } else if (wantedState === "failed") {
      setWanted(null);
    }
    // Runs on the state of the wanted depth, not on the identity of the
    // callbacks above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, wantedState]);

  useEffect(() => {
    if (video?.title) document.title = `${video.title} — vimmary`;
    return () => {
      document.title = "vimmary";
    };
  }, [video?.title]);

  // Opening a finished summary marks it read. Nothing marks it unread again.
  const unread = !!video && video.status === "completed" && !!video.summary && !video.read_at;
  const read = useMutation({
    mutationFn: () => markRead(id!),
    onSuccess: () => {
      queryClient.setQueryData<VideoDetail>(["video", id], (v) => (v ? { ...v, read_at: new Date().toISOString() } : v));
      queryClient.invalidateQueries({ queryKey: ["videos"] });
    },
  });
  useEffect(() => {
    if (unread && read.isIdle) read.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread, id]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["video", id] });

  const ensure = useMutation({
    mutationFn: (depth: Depth) => ensureSummary(id!, depth),
    onSuccess: (state, depth) => {
      if (state.state === "stored") selectDepth(depth);
      else setWanted(depth);
      refresh();
    },
    onError: (err) => showToast(`That depth could not be started: ${(err as Error).message}`),
  });

  const resummarize = useMutation({
    mutationFn: (opts: { depth: Depth; language?: string; provider?: string }) =>
      resummarizeVideo(id!, levelOf(opts.depth), opts.language, opts.provider),
    onSuccess: (_r, opts) => {
      setOptionsOpen(false);
      queryClient.removeQueries({ queryKey: ["video-summary", id] });
      refresh();
      showToast(`Rewriting the ${DEPTH_LABEL[opts.depth].toLowerCase()} summary.`);
    },
    onError: (err) => showToast(`Resummarize failed: ${(err as Error).message}`),
  });

  const retry = useMutation({
    mutationFn: () => retryVideo(id!),
    onSuccess: () => {
      refresh();
      showToast("Queued for another attempt.");
    },
  });

  const transcribe = useMutation({
    mutationFn: () => transcribeVideo(id!),
    onSuccess: () => {
      refresh();
      showToast("Queued for Voxtral transcription.");
    },
  });

  const del = useMutation({
    mutationFn: () => deleteVideo(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["videos"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      navigate("/");
    },
  });

  if (isLoading) return <ReaderSkeleton />;

  if (error || !video) {
    return (
      <div className="page reader-page">
        <Link to="/" className="reader-back">
          <ChevronLeftIcon size={14} />
          Today
        </Link>
        <div style={{ marginTop: 24 }}>
          <Failed
            label="Error"
            title="This summary could not be loaded."
            error={error ? (error as Error).message : "No such summary."}
            actions={
              <Link to="/" className="btn">
                Go to Today
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const isPodcast = video.source === "podcast";
  const noun = isPodcast ? "episode" : "video";
  // Where the list filtered by a channel lives. Episodes keep their own list
  // until the Library has a type filter.
  const listType = isPodcast ? ("podcasts" as const) : undefined;
  const externalUrl = isPodcast ? (video.source_url ?? "") : `https://youtube.com/watch?v=${video.youtube_id}`;
  const karakeepUrl =
    !isPodcast && video.karakeep_bookmark_id && karakeep?.base_url
      ? `${karakeep.base_url}/dashboard/preview/${video.karakeep_bookmark_id}`
      : "";
  const inFlight = isInFlight(video.status);
  const failed = video.status === "failed" || video.status === "no_captions";
  const watching = params.get("watch") === "1" && !failed && !!video.transcript;
  const playable = !isPodcast && video.status === "completed" && !!video.transcript;

  // The player is part of the URL, so a reload or a shared link reopens it at
  // the same second. A jump while it is open replaces the entry instead of
  // adding one per timestamp to the history.
  const openPlayer = (seconds?: number) => {
    const next = new URLSearchParams(params);
    next.set("watch", "1");
    if (seconds !== undefined) next.set("t", String(seconds));
    else next.delete("t");
    setParams(next, { replace: watching });
    if (seconds !== undefined) setSeek({ seconds, nonce: Date.now() });
  };
  const closePlayer = () => {
    const next = new URLSearchParams(params);
    next.delete("watch");
    next.delete("t");
    setParams(next);
    setSeek(null);
    setPlayingChapter(-1);
  };
  // A link that carries ?t= starts there.
  const startAt = Number(params.get("t"));
  const initialSeek: SeekRequest | null =
    params.get("t") && Number.isFinite(startAt) && startAt > 0 ? { seconds: startAt, nonce: 0 } : null;

  const copyMarkdown = () => {
    navigator.clipboard.writeText(markdownOf(video, view));
    showToast("Markdown copied.");
  };
  // The depth on screen, as the server lays it out for paper.
  const pdfUrl = view ? summaryPdfUrl(video.id, view.depth) : "";

  return (
    <div className="page reader-page">
      <div className="reader-head">
        <div className="reader-crumbs">
          <Link to="/" className="reader-back">
            <ChevronLeftIcon size={14} />
            Today
          </Link>
          <span aria-hidden className="reader-slash">
            /
          </span>
          <span className="reader-meta">
            <span className="initial" aria-hidden>
              {(video.channel || "?").slice(0, 1).toUpperCase()}
            </span>
            <Link to={libraryPath({ type: listType, channel: video.channel })} className="reader-channel">
              {video.channel || "Unknown channel"}
            </Link>
            <span aria-hidden>·</span>
            <span>{isPodcast ? "Podcast" : "Video"}</span>
            <span aria-hidden>·</span>
            <span>{shortDate(video.created_at)}</span>
            {video.duration_seconds ? (
              <>
                <span aria-hidden>·</span>
                <span>{formatLength(video.duration_seconds)}</span>
              </>
            ) : null}
            {inFlight ? (
              <span className={`reader-status${video.status === "processing" ? " is-running" : ""}`}>
                {video.status === "processing" ? <RedoIcon size={13} /> : <ClockIcon size={13} />}
                {video.status === "processing" ? "running" : "queued"}
              </span>
            ) : null}
          </span>
        </div>
        <div className="reader-actions">
          {view ? (
            <button type="button" className="btn is-wide-only" onClick={copyMarkdown}>
              <CopyIcon size={14} />
              Copy Markdown
            </button>
          ) : null}
          {pdfUrl ? (
            <a className="btn is-wide-only" href={pdfUrl} download title="Download this depth as PDF">
              <DownloadIcon size={14} />
              PDF
            </a>
          ) : null}
          {externalUrl ? (
            <a className="btn is-wide-only" href={externalUrl} target="_blank" rel="noopener noreferrer">
              <ExternalIcon size={14} />
              {isPodcast ? "Listen" : "YouTube"}
            </a>
          ) : null}
          {karakeepUrl ? (
            <a
              className="btn is-wide-only"
              href={karakeepUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open in Karakeep"
            >
              <BookmarkIcon size={14} />
              Karakeep
            </a>
          ) : null}
          <AssistantMenu
            videoId={video.id}
            title={video.title}
            channel={video.channel}
            sourceUrl={externalUrl}
            summary={view?.text ?? ""}
            hasTranscript={!!video.transcript}
          />
          <ReaderMenu
            depth={selected}
            canResummarize={!!video.transcript && !inFlight}
            onCopy={view ? copyMarkdown : undefined}
            pdfUrl={pdfUrl}
            transcriptUrl={video.transcript ? transcriptMarkdownUrl(video.id) : ""}
            externalUrl={externalUrl}
            externalLabel={isPodcast ? "Listen at the source" : "Open on YouTube"}
            karakeepUrl={karakeepUrl}
            onResummarize={() => resummarize.mutate({ depth: selected })}
            onOptions={() => setOptionsOpen(true)}
            onDelete={() => setConfirmDelete(true)}
          />
        </div>
      </div>

      <h1 className="reader-title">{video.title || video.youtube_id || "Untitled"}</h1>

      {failed ? (
        <div className="reader-cols">
          <FailureState
            video={video}
            busy={retry.isPending || transcribe.isPending}
            onRetry={() => retry.mutate()}
            onTranscribe={() => transcribe.mutate()}
          />
        </div>
      ) : (
        <div className={watching ? "reader-cols is-playing" : "reader-cols"}>
          <article className="reader-article">
            {inFlight ? (
              <div className="notice" role="status" style={{ marginBottom: 20 }}>
                <RedoIcon />
                <span>This {noun} is still being processed. The page updates itself.</span>
              </div>
            ) : null}

            {video.summary ? (
              <LengthControl
                depths={video.depths}
                selected={selected}
                wanted={wanted}
                readMinutes={view?.read_minutes}
                busy={ensure.isPending}
                onPick={(depth) => {
                  if (stateOf(depth) === "stored") selectDepth(depth);
                  else if (stateOf(depth) === "generating") setWanted(depth);
                  else ensure.mutate(depth);
                }}
              />
            ) : null}

            {view?.format === "structured" ? <NarrowToc view={view} /> : null}

            {view ? (
              view.format === "structured" ? (
                <StructuredSummary
                  view={view}
                  canSeek={playable}
                  onSeek={openPlayer}
                  youtubeId={video.youtube_id}
                  playingChapter={watching ? playingChapter : -1}
                  podcast={isPodcast}
                />
              ) : (
                <>
                  <OlderFormat
                    source={video.source}
                    depth={selected}
                    disabled={resummarize.isPending || inFlight || !video.transcript}
                    onRewrite={() => resummarize.mutate({ depth: selected })}
                  />
                  <ProseSummary video={video} view={view} canSeek={playable} onSeek={openPlayer} />
                </>
              )
            ) : otherDepth.isLoading ? (
              <div style={{ marginTop: 28 }}>
                {[96, 100, 88, 70].map((w, i) => (
                  <div key={i} style={{ marginBottom: 12 }}>
                    <Skel w={`${w}%`} h={20} />
                  </div>
                ))}
              </div>
            ) : !inFlight ? (
              <p className="reader-none">No summary yet.</p>
            ) : null}

            {view ? (
              <footer className="reader-foot">
                <span>{generationLine(view)}</span>
                <button
                  type="button"
                  className="btn"
                  disabled={resummarize.isPending || inFlight || !video.transcript}
                  onClick={() => resummarize.mutate({ depth: selected })}
                >
                  <span className="is-narrow-only">
                    <RedoIcon size={14} />
                  </span>
                  Resummarize<span className="is-narrow-only"> {DEPTH_LABEL[selected]}</span>
                </button>
              </footer>
            ) : null}
          </article>

          <Rail
            video={video}
            view={view}
            playable={playable}
            watching={watching}
            seek={seek ?? initialSeek}
            onPlay={() => openPlayer()}
            onSeek={openPlayer}
            onClose={closePlayer}
            onChapter={setPlayingChapter}
          />
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete this ${noun}?`}
        sub={[video.channel, video.title].filter(Boolean).join(" · ")}
        body="The summary, the transcript and the embedding are removed. The source is untouched, so it can be submitted again."
        confirmLabel="Delete"
        danger
        busy={del.isPending}
        onConfirm={() => del.mutate()}
        onCancel={() => setConfirmDelete(false)}
      />

      {optionsOpen ? (
        <ResummarizeDialog
          initialDepth={selected}
          language={video.language}
          providers={providers?.providers ?? []}
          defaultProvider={providers?.default ?? ""}
          busy={resummarize.isPending}
          error={resummarize.error as Error | null}
          onSubmit={(opts) => resummarize.mutate(opts)}
          onCancel={() => setOptionsOpen(false)}
        />
      ) : null}
    </div>
  );
}

/* Loading paints the frame: the back link, the rule and the columns are there
   at once, and only the text is placeholders of its own height. */
function ReaderSkeleton() {
  return (
    <div className="page reader-page" aria-busy="true" aria-label="Loading the summary">
      <div className="reader-head">
        <div className="reader-crumbs">
          <Link to="/" className="reader-back">
            <ChevronLeftIcon size={14} />
            Today
          </Link>
          <Skel w={180} h={12} />
        </div>
      </div>
      <div style={{ marginTop: 18 }}>
        <Skel w="70%" h={38} />
      </div>
      <div className="reader-cols" aria-hidden>
        <div className="reader-article">
          <Skel w={220} h={36} />
          <div style={{ marginTop: 32 }}>
            {[100, 96, 60].map((w, i) => (
              <div key={i} style={{ marginBottom: 12 }}>
                <Skel w={`${w}%`} h={24} />
              </div>
            ))}
          </div>
        </div>
        <div className="reader-rail">
          <span className="thumb" />
        </div>
      </div>
    </div>
  );
}

/* ── The `…` menu ─────────────────────────────────────────────────────────── */

function ReaderMenu({
  depth,
  canResummarize,
  onCopy,
  pdfUrl,
  transcriptUrl,
  externalUrl,
  externalLabel,
  karakeepUrl,
  onResummarize,
  onOptions,
  onDelete,
}: {
  depth: Depth;
  canResummarize: boolean;
  onCopy?: () => void;
  pdfUrl: string;
  transcriptUrl: string;
  externalUrl: string;
  externalLabel: string;
  karakeepUrl: string;
  onResummarize: () => void;
  onOptions: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const onKeyDown = useMenuKeys(menuRef);
  useDismiss(wrapRef, open, () => {
    setOpen(false);
    buttonRef.current?.focus();
  });
  // Focus goes back to the button first: a dialog the action opens returns
  // focus to where it was, and the menu item is gone by then.
  const run = (action: () => void) => () => {
    setOpen(false);
    buttonRef.current?.focus();
    action();
  };

  return (
    <div ref={wrapRef} className="reader-menu-wrap">
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-icon"
        aria-label="More: resummarize, delete"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <DotsIcon />
      </button>
      {open ? (
        <div ref={menuRef} role="menu" aria-label="More" className="pop menu reader-menu" onKeyDown={onKeyDown}>
          {/* Below 600px the head-row buttons live here instead. */}
          {onCopy ? (
            <button type="button" role="menuitem" className="menu-item is-narrow-only" onClick={run(onCopy)}>
              <CopyIcon />
              Copy Markdown
            </button>
          ) : null}
          {pdfUrl ? (
            <a role="menuitem" className="menu-item is-narrow-only" href={pdfUrl} download onClick={() => setOpen(false)}>
              <DownloadIcon />
              Download PDF
            </a>
          ) : null}
          {externalUrl ? (
            <a
              role="menuitem"
              className="menu-item is-narrow-only"
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
            >
              <ExternalIcon />
              {externalLabel}
            </a>
          ) : null}
          {karakeepUrl ? (
            <a
              role="menuitem"
              className="menu-item is-narrow-only"
              href={karakeepUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
            >
              <BookmarkIcon />
              Open in Karakeep
            </a>
          ) : null}
          <div className="menu-sep is-narrow-only" />
          {transcriptUrl ? (
            <>
              <a role="menuitem" className="menu-item has-hint" href={transcriptUrl} download onClick={() => setOpen(false)}>
                <DownloadIcon />
                <span>
                  Download transcript
                  <span className="hint">The full text as Markdown</span>
                </span>
              </a>
              <div className="menu-sep" />
            </>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="menu-item has-hint"
            disabled={!canResummarize}
            onClick={run(onResummarize)}
          >
            <RedoIcon />
            <span>
              Resummarize
              <span className="hint">Regenerates {DEPTH_LABEL[depth]}, the depth on screen</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item has-hint"
            disabled={!canResummarize}
            onClick={run(onOptions)}
          >
            <SlidersIcon />
            <span>
              Resummarize with options…
              <span className="hint">Depth, language, provider</span>
            </span>
          </button>
          <div className="menu-sep" />
          <button type="button" role="menuitem" className="menu-item is-danger" onClick={run(onDelete)}>
            <TrashIcon />
            Delete…
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ── Open in an assistant ─────────────────────────────────────────────────── */

/** Opens a new chat in the assistant picked in Settings, with the summary on
 *  screen or the full transcript in its input. A text too long for a link
 *  goes to the clipboard, and the chat opens with a line that says so. */
function AssistantMenu({
  videoId,
  title,
  channel,
  sourceUrl,
  summary,
  hasTranscript,
}: {
  videoId: string;
  title: string;
  channel: string;
  sourceUrl: string;
  summary: string;
  hasTranscript: boolean;
}) {
  const showToast = useShowToast();
  const [assistant] = useAssistant();
  const name = assistantLabel(assistant);
  const targets = assistantTargets(assistant);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const onKeyDown = useMenuKeys(menuRef);
  useDismiss(wrapRef, open, () => {
    setOpen(false);
    buttonRef.current?.focus();
  });
  // Loaded when the menu opens, so the click that opens the chat needs no
  // round-trip: a browser lets a click open a window and write the clipboard,
  // not a promise that settles later.
  const transcript = useQuery({
    queryKey: ["transcript-md", videoId],
    queryFn: () => getTranscriptMarkdown(videoId),
    enabled: open && hasTranscript,
    staleTime: Infinity,
  });

  if (!summary && !hasTranscript) return null;

  const hand = (target: AssistantTarget, kind: "Summary" | "Transcript", body: string) => () => {
    setOpen(false);
    buttonRef.current?.focus();
    const { prompt, paste } = handoff(handoffHeading(kind, title, channel, sourceUrl), body, target.limit);
    if (paste !== null) {
      navigator.clipboard.writeText(paste).then(
        () => showToast(`${kind} copied. Paste it into the chat.`),
        () => showToast.error(`The ${kind.toLowerCase()} could not be copied.`, "The browser refused access to the clipboard."),
      );
    }
    const url = target.url(prompt);
    if (target.newTab) window.open(url, "_blank", "noopener");
    else window.location.href = url;
  };

  const transcriptText = transcript.data ?? "";
  const transcriptHint = (target: AssistantTarget) =>
    transcript.isError
      ? "The transcript could not be loaded"
      : !transcriptText
        ? "Loading…"
        : handoff(handoffHeading("Transcript", title, channel, sourceUrl), transcriptText, target.limit).paste !== null
          ? "Long: copied, then pasted into the chat"
          : "The full text";

  return (
    <div ref={wrapRef} className="reader-menu-wrap">
      <button
        ref={buttonRef}
        type="button"
        className="btn"
        aria-label={`Open in ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <SparkleIcon size={14} />
        <span className="is-wide-only">{name}</span>
      </button>
      {open ? (
        <div ref={menuRef} role="menu" aria-label={`Open in ${name}`} className="pop menu reader-menu" onKeyDown={onKeyDown}>
          {targets.map((target, i) => (
            <div key={target.label} role="none">
              {i > 0 ? <div className="menu-sep" /> : null}
              <div className="menu-label">{target.label}</div>
              {summary ? (
                <button type="button" role="menuitem" className="menu-item" onClick={hand(target, "Summary", summary)}>
                  <SparkleIcon />
                  Summary
                </button>
              ) : null}
              {hasTranscript ? (
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item has-hint"
                  disabled={!transcriptText}
                  onClick={hand(target, "Transcript", transcriptText)}
                >
                  <LinesIcon />
                  <span>
                    Transcript
                    <span className="hint">{transcriptHint(target)}</span>
                  </span>
                </button>
              ) : null}
            </div>
          ))}
          <div className="menu-sep" />
          <Link role="menuitem" className="menu-item" to="/settings?tab=assistant" onClick={() => setOpen(false)}>
            <SlidersIcon />
            Choose the assistant…
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/* ── Length control ───────────────────────────────────────────────────────── */

function LengthControl({
  depths,
  selected,
  wanted,
  readMinutes,
  busy,
  onPick,
}: {
  depths: DepthState[];
  selected: Depth;
  wanted: Depth | null;
  readMinutes?: number;
  busy: boolean;
  onPick: (depth: Depth) => void;
}) {
  const generating = depths.find((d) => d.state === "generating");
  const failed = depths.find((d) => d.state === "failed");
  const hint = lengthHint(depths);

  return (
    <>
      <div className="length">
        <div role="group" aria-label="Summary length" className="seg length-seg">
          {depths.map((d) => {
            const label = DEPTH_LABEL[d.depth];
            const active = d.depth === selected;
            if (d.state === "generating") {
              return (
                <button
                  key={d.depth}
                  type="button"
                  aria-pressed={false}
                  aria-busy="true"
                  aria-label={`${label}, generating`}
                  className="is-busy"
                  onClick={() => onPick(d.depth)}
                >
                  <span className="length-name">
                    {label}
                    <RedoIcon size={14} className="spin" />
                  </span>
                  <span className="length-sub">generating</span>
                </button>
              );
            }
            if (d.state !== "stored") {
              return (
                <button
                  key={d.depth}
                  type="button"
                  aria-pressed={false}
                  aria-label={`${label}, not generated yet. Picking it generates a ${label.toLowerCase()} summary.`}
                  disabled={busy}
                  onClick={() => onPick(d.depth)}
                >
                  <span className="length-name">
                    {label}
                    <DashedPlusIcon size={14} />
                  </span>
                  <span className="length-sub">not generated</span>
                </button>
              );
            }
            return (
              <button key={d.depth} type="button" aria-pressed={active} onClick={() => onPick(d.depth)}>
                {label}
              </button>
            );
          })}
        </div>
        {readMinutes ? <span className="length-read">{readMinutes} min read</span> : null}
      </div>

      {generating ? (
        <Generating state={generating} current={selected} opens={wanted === generating.depth} />
      ) : hint ? (
        <p className="length-hint">{hint}</p>
      ) : null}

      {failed && !generating ? (
        <div className="length-failed" role="alert">
          <p>
            <strong>{DEPTH_LABEL[failed.depth]} was not written.</strong> Picking it tries again.
          </p>
          <pre className="quoted">{failed.error}</pre>
        </div>
      ) : null}
    </>
  );
}

/** The progress of a depth being written. The current depth stays on screen. */
function Generating({ state, current, opens }: { state: DepthState; current: Depth; opens: boolean }) {
  const started = state.started_at ? new Date(state.started_at).getTime() : Date.now();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const elapsed = Math.max(0, Math.round((now - started) / 1000));
  const label = DEPTH_LABEL[state.depth];

  return (
    <div role="status" className="generating">
      <div className="generating-row">
        <span className="generating-bar" aria-hidden>
          <span style={{ width: `${generationProgress(state.depth, elapsed) * 100}%` }} />
        </span>
        <span className="generating-label">
          Generating {label} · {formatClock(elapsed)}
        </span>
      </div>
      <p>
        {DEPTH_LABEL[current]} stays here meanwhile. {label} {opens ? "opens when it is done and" : "can be picked when it is done and"} is kept
        afterwards.
      </p>
    </div>
  );
}

/* ── The article ──────────────────────────────────────────────────────────── */

/** A timestamp that opens the player there. A modified click keeps the link's
 * own target, the video on YouTube at that second. */
function Stamp({
  seconds,
  small,
  youtubeId,
  onSeek,
}: {
  seconds: number;
  small?: boolean;
  youtubeId?: string;
  onSeek: (seconds: number) => void;
}) {
  const label = formatClock(seconds);
  return (
    <a
      className={small ? "ts is-sm" : "ts"}
      href={youtubeId ? `https://youtube.com/watch?v=${youtubeId}&t=${seconds}` : "#"}
      aria-label={`Jump to ${label}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onSeek(seconds);
      }}
    >
      {small ? null : <PlayIcon />}
      {label}
    </a>
  );
}

function ThingsToTry({ items, title = "Things to try" }: { items: string[]; title?: string }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="try" className="reader-section">
      <h2 id="try">{title}</h2>
      <ul className="reader-list">
        {items.map((item, i) => (
          <li key={i}>
            <ArrowRightIcon />
            <p>
              <Inline text={item} />
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StructuredSummary({
  view,
  canSeek,
  onSeek,
  youtubeId,
  playingChapter,
  podcast,
}: {
  view: SummaryView;
  canSeek: boolean;
  onSeek: (seconds: number) => void;
  youtubeId: string;
  /** The chapter the player is in, -1 while nothing plays. */
  playingChapter: number;
  /** A conversation: its sections are named for one. */
  podcast: boolean;
}) {
  const keyPoints = view.key_points ?? [];
  const people = view.people ?? [];
  const disagreements = view.disagreements ?? [];
  const chapters = view.chapters ?? [];
  const retold = chapters.some((c) => c.summary.trim() !== "");

  return (
    <>
      <section aria-labelledby="short" className="reader-short">
        <h2 id="short" className="label is-accent">
          In short
        </h2>
        <p>{view.in_short}</p>
      </section>

      {people.length > 0 ? (
        <section aria-labelledby="people" className="reader-people">
          <h2 id="people" className="label">
            In this conversation
          </h2>
          <ul>
            {people.map((p, i) => (
              <li key={i}>
                <span className={i === 0 ? "person-initials is-first" : "person-initials"} aria-hidden>
                  {initials(p.name)}
                </span>
                <span>
                  <span className="person-name">{p.name}</span>
                  {p.role ? <span className="person-role">{p.role}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {keyPoints.length > 0 ? (
        <section aria-labelledby="keys" className={people.length > 0 ? "reader-section is-after-people" : "reader-section"}>
          <h2 id="keys">Key points</h2>
          <ol className="reader-list">
            {keyPoints.map((k, i) => (
              <li key={i}>
                <p>
                  <strong>{k.claim}</strong> {k.detail}
                </p>
                {canSeek && k.timestamp !== null ? (
                  <Stamp seconds={k.timestamp} youtubeId={youtubeId} onSeek={onSeek} />
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {disagreements.length > 0 ? (
        <section aria-labelledby="disagree" className="reader-section reader-disagree">
          <h2 id="disagree">Where they disagree</h2>
          <p className="disagree-note">Left open in the episode.</p>
          {disagreements.map((d, i) => (
            <div key={i}>
              <h3>{d.question}</h3>
              <div className="disagree-sides">
                {d.positions.map((p, j) => (
                  <div key={j}>
                    <div className="disagree-speaker">
                      <span>{p.speaker}</span>
                      {canSeek && p.timestamp !== null ? (
                        <Stamp seconds={p.timestamp} small youtubeId={youtubeId} onSeek={onSeek} />
                      ) : null}
                    </div>
                    <p>
                      <Inline text={p.position} />
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {retold ? (
        <section aria-labelledby="chap" className="reader-section reader-chapters">
          <h2 id="chap">{podcast ? "Segment by segment" : "Chapter by chapter"}</h2>
          {chapters.map((c, i) => (
            <div key={i} id={chapterId(i)} className="chapter">
              <span className="chapter-no" aria-hidden>
                {String(i + 1).padStart(2, "0")}
              </span>
              <div className="chapter-body">
                <div className="chapter-head">
                  <h3>{c.title}</h3>
                  {canSeek && c.timestamp !== null ? (
                    <Stamp seconds={c.timestamp} small youtubeId={youtubeId} onSeek={onSeek} />
                  ) : null}
                  {i === playingChapter ? (
                    <span className="chapter-playing">
                      <PauseBarsIcon />
                      Playing
                    </span>
                  ) : null}
                </div>
                {parseBlocks(c.summary).map((block, j) =>
                  block.kind === "quote" ? (
                    <blockquote key={j}>
                      <Inline text={block.text} />
                    </blockquote>
                  ) : (
                    <p key={j}>
                      <Inline text={block.text} />
                    </p>
                  ),
                )}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      <ThingsToTry items={view.action_items ?? []} title={podcast ? "Takeaways" : "Things to try"} />

      {view.references?.length ? (
        <section aria-labelledby="refs" className="reader-section">
          <h2 id="refs">Mentioned</h2>
          <ul className="reader-refs">
            {view.references.map((r, i) => (
              <li key={i}>
                <span>
                  <Inline text={r.text} />
                </span>
                {r.kind ? <span className="ref-kind">{r.kind}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/* Above a prose summary: the offer to rewrite it in the current format. It is
   the ordinary Resummarize, so it costs a model call and is never automatic.
   Where a stored custom prompt would answer in prose again, the note says
   where to change that instead of offering a rewrite that changes nothing. */
function OlderFormat({
  source,
  depth,
  disabled,
  onRewrite,
}: {
  source: VideoDetail["source"];
  depth: Depth;
  disabled: boolean;
  onRewrite: () => void;
}) {
  const { data: prompts } = useQuery({
    queryKey: ["settings", "prompts", source],
    queryFn: () => fetchSummaryPrompts(source),
    retry: false,
  });
  return (
    <aside className="notice reader-older" aria-label="Older summary format">
      {keepsProse(prompts, depth) ? (
        <p>
          This summary is in the older prose format, and the custom prompt for this depth still asks for it.{" "}
          <Link to="/settings?tab=summaries">Reset or rewrite the prompt</Link> to get key points and chapters.
        </p>
      ) : (
        <>
          <p>This summary is in the older prose format, without key points with timestamps or chapters.</p>
          <button type="button" className="btn" disabled={disabled} onClick={onRewrite}>
            Rewrite
          </button>
        </>
      )}
    </aside>
  );
}

/* A summary from before the structured format: one prose block as the model
   wrote it, then its key points and action items from the row's metadata. */
function ProseSummary({
  video,
  view,
  canSeek,
  onSeek,
}: {
  video: VideoDetail;
  view: SummaryView;
  canSeek: boolean;
  onSeek: (seconds: number) => void;
}) {
  // The metadata belongs to the row's own summary, not to another depth.
  const own = view.depth === video.depth;
  const keyPoints = own ? (video.metadata?.key_points ?? []) : [];
  const actionItems = own ? (video.metadata?.action_items ?? []) : [];

  return (
    <>
      <div className="reader-prose">
        <ReactMarkdown>{view.text}</ReactMarkdown>
      </div>
      {keyPoints.length > 0 ? (
        <section aria-labelledby="keys" className="reader-section">
          <h2 id="keys">Key points</h2>
          <ol className="reader-list">
            {keyPoints.map((raw, i) => {
              const { text, seconds } = parseLegacyKeyPoint(raw);
              return (
                <li key={i}>
                  <p>
                    <Inline text={text} />
                  </p>
                  {canSeek && seconds !== null ? (
                    <Stamp seconds={seconds} youtubeId={video.youtube_id} onSeek={onSeek} />
                  ) : null}
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}
      <ThingsToTry items={actionItems} />
    </>
  );
}

/* ── The rail ─────────────────────────────────────────────────────────────── */

function Rail({
  video,
  view,
  playable,
  watching,
  seek,
  onPlay,
  onSeek,
  onClose,
  onChapter,
}: {
  video: VideoDetail;
  view: SummaryView | undefined;
  playable: boolean;
  watching: boolean;
  seek: SeekRequest | null;
  onPlay: () => void;
  onSeek: (seconds: number) => void;
  onClose: () => void;
  onChapter: (index: number) => void;
}) {
  const isPodcast = video.source === "podcast";
  const listType = isPodcast ? ("podcasts" as const) : undefined;
  const chapters = view?.format === "structured" ? (view.chapters ?? []) : [];
  const retold = chapters.some((c) => c.summary.trim() !== "");
  const topics = video.metadata?.topics ?? [];
  const words = useMemo(() => countWords(video.transcript), [video.transcript]);
  const current = useCurrentChapter(retold ? chapters.length : 0, view?.depth);
  const artLabel = isPodcast ? `Cover of ${video.channel}` : `Still from ${video.title}`;
  // The player reports the chapter it is in by its place among the chapters
  // that have a start time; the article counts all of them.
  const timed = useMemo(() => {
    const list: (TimedChapter & { index: number })[] = [];
    chapters.forEach((c, index) => {
      if (c.timestamp !== null) list.push({ title: c.title, start: c.timestamp, index });
    });
    return list;
  }, [chapters]);

  if (watching) {
    return (
      <aside aria-label={playable ? "Player and transcript" : "Transcript"} className="reader-rail is-playing">
        <div className="rail-sticky">
          <RailPlayer
            videoId={video.id}
            youtubeId={playable ? video.youtube_id : ""}
            durationSeconds={video.duration_seconds}
            transcript={video.transcript ?? ""}
            words={words}
            chapters={timed}
            seek={seek}
            onClose={onClose}
            onChapter={(i) => onChapter(i < 0 ? -1 : (timed[i]?.index ?? -1))}
          />
        </div>
        <RailTopics topics={topics} listType={listType} />
        <RailRelated related={video.related} />
      </aside>
    );
  }

  return (
    <aside aria-label={isPodcast ? "Episode and navigation" : "Video and navigation"} className="reader-rail">
      <div className="rail-player">
        {playable ? (
          <a
            href="?watch=1"
            aria-label="Play the video here, with the transcript following along"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              onPlay();
            }}
          >
            <Thumb source={video.source} src={video.thumbnail_url} label={artLabel} durationSeconds={video.duration_seconds}>
              <span className="thumb-play" aria-hidden>
                <PlayIcon size={18} />
              </span>
            </Thumb>
          </a>
        ) : (
          <Thumb source={video.source} src={video.thumbnail_url} label={artLabel} durationSeconds={video.duration_seconds} />
        )}
        {playable ? <p>Plays here with the transcript following along.</p> : null}
        {video.transcript ? (
          <a
            className="rail-transcript"
            href="?watch=1"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              onPlay();
            }}
          >
            <LinesIcon size={14} />
            Transcript
            <span>{words.toLocaleString()} words</span>
          </a>
        ) : null}
      </div>

      {isPodcast ? (
        <div>
          <h2 className="label">Episode</h2>
          <dl className="rail-facts">
            <dt>Show</dt>
            <dd>
              <Link to={libraryPath({ type: listType, channel: video.channel })}>{video.channel}</Link>
            </dd>
            {video.published_at ? (
              <>
                <dt>Published</dt>
                <dd>{longDay(video.published_at)}</dd>
              </>
            ) : null}
            {video.duration_seconds ? (
              <>
                <dt>Duration</dt>
                <dd>{formatClock(video.duration_seconds)}</dd>
              </>
            ) : null}
            <dt>Added</dt>
            <dd>{longDay(video.created_at)}</dd>
          </dl>
        </div>
      ) : null}

      {chapters.length > 0 ? (
        <nav aria-label={isPodcast ? "Segments" : "Chapters"} className="rail-chapters">
          <h2 className="label">{isPodcast ? "Segments" : "Chapters"}</h2>
          <ol>
            {chapters.map((c, i) => {
              const stamp = c.timestamp !== null ? formatClock(c.timestamp) : String(i + 1).padStart(2, "0");
              // With the chapters retold below, a row scrolls to its chapter.
              // At the short depth there is nothing to scroll to, so it
              // opens the player at the chapter's start where it can.
              if (retold) {
                return (
                  <li key={i}>
                    <a href={`#${chapterId(i)}`} aria-current={i === current ? "true" : undefined}>
                      <span>{stamp}</span>
                      {c.title}
                    </a>
                  </li>
                );
              }
              return (
                <li key={i}>
                  {playable && c.timestamp !== null ? (
                    <a
                      href={`?watch=1&t=${c.timestamp}`}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                        e.preventDefault();
                        onSeek(c.timestamp!);
                      }}
                    >
                      <span>{stamp}</span>
                      {c.title}
                    </a>
                  ) : (
                    <span className="rail-chapter-plain">
                      <span>{stamp}</span>
                      {c.title}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}

      <RailTopics topics={topics} listType={listType} />
      <RailRelated related={video.related} />
    </aside>
  );
}

function RailTopics({ topics, listType }: { topics: string[]; listType?: "podcasts" }) {
  const [all, setAll] = useState(false);
  if (topics.length === 0) return null;
  const shown = all ? topics : topics.slice(0, TOPICS_SHOWN);
  return (
    <div>
      <h2 className="label">Topics</h2>
      <div className="rail-topics">
        {shown.map((t) => (
          <Link key={t} to={libraryPath({ type: listType, topic: t })} className="chip">
            {t}
          </Link>
        ))}
        {topics.length > shown.length ? (
          <button
            type="button"
            className="rail-more"
            aria-label={`Show ${topics.length - shown.length} more topics`}
            onClick={() => setAll(true)}
          >
            +{topics.length - shown.length}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function RailRelated({ related }: { related: VideoDetail["related"] }) {
  if (!related?.length) return null;
  return (
    <div>
      <h2 className="label">Related in your library</h2>
      <ul className="rail-related">
        {related.map((r) => (
          <li key={r.id}>
            <Link to={`/${r.source === "podcast" ? "podcast" : "video"}/${r.id}`}>
              <span>{r.title}</span>
              <span>
                {r.channel} · shares “{r.topic}”
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* On a phone the chapter list is a row under the length control that opens
   in place: the rail is below the article there, out of reach while reading. */
function NarrowToc({ view }: { view: SummaryView }) {
  const chapters = view.chapters ?? [];
  const retold = chapters.some((c) => c.summary.trim() !== "");
  const current = useCurrentChapter(retold ? chapters.length : 0, view.depth);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  if (!retold) return null;
  return (
    <details ref={detailsRef} className="toc-narrow">
      <summary>
        <span className="label">Chapters</span>
        <span className="toc-count">{chapters.length}</span>
        <span className="toc-current">{chapters[current]?.title}</span>
        <ChevronDownIcon />
      </summary>
      <nav aria-label="Chapters" className="rail-chapters">
        <ol>
          {chapters.map((c, i) => (
            <li key={i}>
              <a
                href={`#${chapterId(i)}`}
                aria-current={i === current ? "true" : undefined}
                onClick={() => detailsRef.current?.removeAttribute("open")}
              >
                <span>{c.timestamp !== null ? formatClock(c.timestamp) : String(i + 1).padStart(2, "0")}</span>
                {c.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
    </details>
  );
}

/** Which chapter the reader is in, following the scroll position. */
function useCurrentChapter(count: number, depth: Depth | undefined): number {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    if (count === 0) return;
    const measure = () => {
      const tops: number[] = [];
      for (let i = 0; i < count; i++) {
        const el = document.getElementById(chapterId(i));
        if (el) tops.push(el.getBoundingClientRect().top);
      }
      // Just under the sticky header: the chapter a jump lands on is the
      // current one, however short it is.
      const header = document.querySelector("header.header");
      const line = (header ? header.getBoundingClientRect().bottom : 0) + 48;
      const at = currentChapter(tops, line);
      setCurrent(Math.max(0, at));
    };
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [count, depth]);
  return current;
}

/* ── Failed and no captions ───────────────────────────────────────────────── */

/* The article is replaced rather than pushed down: on a failure the error is
   the content, quoted as the server recorded it. */
function FailureState({
  video,
  busy,
  onRetry,
  onTranscribe,
}: {
  video: VideoDetail;
  busy: boolean;
  onRetry: () => void;
  onTranscribe: () => void;
}) {
  const noCaptions = video.status === "no_captions";
  const retryButton = (primary: boolean) => (
    <button type="button" className={primary ? "btn btn-primary" : "btn"} disabled={busy} onClick={onRetry}>
      Try again
    </button>
  );
  const transcribeButton = (primary: boolean) =>
    video.source === "youtube" ? (
      <button type="button" className={primary ? "btn btn-primary" : "btn"} disabled={busy} onClick={onTranscribe}>
        Transcribe with Voxtral
      </button>
    ) : null;

  if (noCaptions) {
    return (
      <Failed
        label="No captions"
        icon={<NoCaptionsIcon size={14} />}
        title="YouTube has no transcript for this one."
        error={video.error_message || undefined}
        actions={
          <>
            {transcribeButton(true)}
            {retryButton(false)}
          </>
        }
      >
        Voxtral can transcribe the audio instead. It costs a transcription call and takes about as long as the video.
      </Failed>
    );
  }
  return (
    <Failed
      title="This summary did not finish."
      error={video.error_message || "No message was recorded."}
      actions={
        <>
          {retryButton(true)}
          {transcribeButton(false)}
        </>
      }
    />
  );
}

/* ── Resummarize with options ─────────────────────────────────────────────── */

function ResummarizeDialog({
  initialDepth,
  language,
  providers,
  defaultProvider,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  initialDepth: Depth;
  language?: string;
  providers: string[];
  defaultProvider: string;
  busy: boolean;
  error: Error | null;
  onSubmit: (opts: { depth: Depth; language?: string; provider?: string }) => void;
  onCancel: () => void;
}) {
  const [depth, setDepth] = useState<Depth>(initialDepth);
  const [lang, setLang] = useState("");
  const [provider, setProvider] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="dialog-backdrop" onClick={onCancel}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="resum-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="resum-title" className="dialog-title">
          Summarize again
        </h2>
        <p className="dialog-body">
          The transcript is reused; the summary at the chosen depth is rewritten and becomes the one lists and search
          show.
        </p>
        <div className="field" style={{ marginTop: 16 }}>
          <label id="resum-depth">Depth</label>
          <div role="group" aria-labelledby="resum-depth" className="seg">
            {DEPTHS.map((d) => (
              <button key={d} type="button" aria-pressed={d === depth} onClick={() => setDepth(d)}>
                {DEPTH_LABEL[d]}
              </button>
            ))}
          </div>
        </div>
        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="resum-lang">Language</label>
          <select id="resum-lang" className="select" value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">Auto ({language || "unknown"})</option>
            <option value="en">English</option>
            <option value="de">German</option>
            <option value="fr">French</option>
            <option value="es">Spanish</option>
          </select>
        </div>
        {providers.length > 1 ? (
          <div className="field" style={{ marginTop: 14 }}>
            <label htmlFor="resum-provider">Provider</label>
            <select id="resum-provider" className="select" value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="">Default ({defaultProvider})</option>
              {providers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {error ? <p className="field-error">{error.message}</p> : null}
        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => onSubmit({ depth, language: lang || undefined, provider: provider || undefined })}
          >
            {busy ? "Working…" : "Summarize"}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
