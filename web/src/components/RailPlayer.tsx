import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getVideoSegments } from "../api.ts";
import { useYouTubePlayer } from "../hooks/useYouTubePlayer.ts";
import { formatClock } from "../reader.ts";
import {
  chapterLineStarts,
  findActiveIndex,
  findChapterIndex,
  searchSegments,
  splitMatches,
  type TimedChapter,
} from "../transcript.ts";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ExternalIcon,
  MagnifierIcon,
  XIcon,
} from "./icons.tsx";

/** How long a manual scroll suppresses the follow-along auto-scroll. */
const SCROLL_GRACE_MS = 3000;

/** A jump another part of the page asks for. `nonce` makes a repeated jump to
 * the same second a new request. */
export interface SeekRequest {
  seconds: number;
  nonce: number;
}

interface Props {
  videoId: string;
  /** Empty for a row without a video to play (a podcast episode): the rail
   * then holds the transcript alone. */
  youtubeId: string;
  durationSeconds?: number;
  /** The plain transcript, shown when no timed one exists. */
  transcript: string;
  words: number;
  /** The chapters of the summary on screen that carry a start time. */
  chapters: TimedChapter[];
  seek: SeekRequest | null;
  onClose: () => void;
  /** Reports the chapter that is playing, -1 for none. */
  onChapter: (index: number) => void;
}

/**
 * The player in the reader's rail: the video, the chapter it is in, and the
 * transcript following along. The article beside it stays.
 */
export default function RailPlayer(props: Props) {
  const { videoId, youtubeId, transcript, words, onClose } = props;

  // The timed transcript loads only once the player is open: on a video from
  // before the segments column this is the server's one InnerTube fetch.
  const segments = useQuery({
    queryKey: ["video-segments", videoId],
    queryFn: () => getVideoSegments(videoId),
    enabled: youtubeId !== "",
    staleTime: Infinity,
    retry: false,
  });

  if (youtubeId && segments.data?.available) {
    return <TimedPlayer {...props} segments={segments.data.segments} />;
  }

  // Until it is known whether a timed transcript exists the frame stays
  // empty: starting the video now and again once the lines arrive would load
  // the embed twice.
  if (youtubeId && segments.isLoading) {
    return (
      <section aria-labelledby="player-h" className="rp-player" aria-busy="true">
        <PlayerHead youtubeId={youtubeId} time={props.seek?.seconds ?? 0} onClose={onClose} />
        <div className="rp-frame" />
      </section>
    );
  }

  // No timing: a podcast episode, a Voxtral transcript, or a fetch that
  // failed. The video still plays where there is one; the transcript is text.
  return (
    <>
      {youtubeId ? <VideoOnly {...props} /> : null}
      <section aria-labelledby="tx-h" className="rp-transcript">
        <div className="rp-head">
          <h2 id="tx-h" className="label">
            Transcript
          </h2>
          <span className="rp-count">
            {words.toLocaleString()} words{segments.isLoading ? " · loading the timed transcript…" : ""}
          </span>
          {youtubeId ? null : (
            <button type="button" className="rp-close" aria-label="Close transcript" onClick={onClose}>
              <XIcon />
            </button>
          )}
        </div>
        {segments.isError ? (
          <p className="rp-hint">
            The timed transcript could not be fetched.{" "}
            <button type="button" className="rp-link" onClick={() => segments.refetch()}>
              Try again
            </button>
          </p>
        ) : null}
        <div className="rp-pane rp-plain" tabIndex={0}>
          {transcript}
        </div>
      </section>
    </>
  );
}

function PlayerHead({
  youtubeId,
  time,
  onClose,
}: {
  youtubeId: string;
  time: number;
  onClose: () => void;
}) {
  return (
    <div className="rp-head">
      <h2 id="player-h" className="label">
        Playing
      </h2>
      <div className="rp-head-actions">
        <a
          href={`https://youtube.com/watch?v=${youtubeId}&t=${Math.floor(time)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalIcon size={14} />
          YouTube at {formatClock(time)}
        </a>
        <button type="button" className="rp-close" aria-label="Close player" onClick={onClose}>
          <XIcon />
        </button>
      </div>
    </div>
  );
}

function EmbedFailed({ youtubeId }: { youtubeId: string }) {
  return (
    <div className="rp-unavailable">
      <div className="label">Player unavailable</div>
      <p>
        <strong>This video cannot be embedded.</strong> The creator disabled external playback, or the player failed to
        load.
      </p>
      <a className="btn" href={`https://youtube.com/watch?v=${youtubeId}`} target="_blank" rel="noopener noreferrer">
        Watch on YouTube
      </a>
    </div>
  );
}

/** The video without a timed transcript: it plays and seeks, nothing follows. */
function VideoOnly({ youtubeId, seek, onClose }: Props) {
  const { containerRef, ready, currentTime, embedError, seekTo } = useYouTubePlayer(youtubeId);
  useEffect(() => {
    if (seek && ready) seekTo(seek.seconds);
  }, [seek, ready, seekTo]);
  return (
    <section aria-labelledby="player-h" className="rp-player">
      <PlayerHead youtubeId={youtubeId} time={currentTime} onClose={onClose} />
      {embedError ? <EmbedFailed youtubeId={youtubeId} /> : <div className="rp-frame" ref={containerRef} />}
    </section>
  );
}

function TimedPlayer({
  youtubeId,
  durationSeconds,
  words,
  chapters,
  seek,
  onClose,
  onChapter,
  segments,
}: Props & { segments: { s: number; d: number; t: string }[] }) {
  const { containerRef, ready, playing, currentTime, embedError, seekTo } = useYouTubePlayer(youtubeId);

  const [query, setQuery] = useState("");
  const [hitPos, setHitPos] = useState(0);
  const paneRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLElement | null)[]>([]);
  const userScrolledAt = useRef(0);

  const activeIndex = findActiveIndex(segments, currentTime);
  const hits = useMemo(() => searchSegments(segments, query), [segments, query]);
  const currentHit = hits.length ? hits[Math.min(hitPos, hits.length - 1)] : -1;
  const chapterStarts = useMemo(() => chapterLineStarts(segments, chapters), [segments, chapters]);
  const chapterIndex = findChapterIndex(chapters, currentTime);

  useEffect(() => setHitPos(0), [query]);

  useEffect(() => {
    onChapter(chapterIndex);
    // The parent's callback is not a dependency: the chapter is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterIndex]);
  useEffect(() => () => onChapter(-1), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (seek && ready) seekTo(seek.seconds);
  }, [seek, ready, seekTo]);

  // Scrolls a line into the pane's view without moving the page: the article
  // beside the player is being read.
  const reveal = (index: number, center: boolean) => {
    const pane = paneRef.current;
    const row = rowRefs.current[index];
    if (!pane || !row) return;
    // The pane is the rows' offset parent (position: relative in reader.css).
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (center) {
      pane.scrollTop = top - (pane.clientHeight - row.offsetHeight) / 2;
    } else if (top < pane.scrollTop) {
      pane.scrollTop = top - 8;
    } else if (bottom > pane.scrollTop + pane.clientHeight) {
      pane.scrollTop = bottom - pane.clientHeight + 8;
    }
  };

  // Follow playback unless the reader is scrolling on their own.
  useEffect(() => {
    if (!playing || activeIndex < 0) return;
    if (Date.now() - userScrolledAt.current < SCROLL_GRACE_MS) return;
    reveal(activeIndex, false);
  }, [activeIndex, playing]);

  const jumpToHit = (pos: number) => {
    if (!hits.length) return;
    const next = ((pos % hits.length) + hits.length) % hits.length;
    setHitPos(next);
    userScrolledAt.current = 0;
    reveal(hits[next], true);
  };

  const markScrolled = () => {
    userScrolledAt.current = Date.now();
  };

  const jumpToChapter = (index: number) => {
    const chapter = chapters[index];
    if (chapter) seekTo(chapter.start);
  };

  const end = durationSeconds && durationSeconds > 0 ? durationSeconds : (segments[segments.length - 1]?.s ?? 0) + 30;
  const shownChapter = Math.max(0, chapterIndex);

  return (
    <>
      <section aria-labelledby="player-h" className="rp-player">
        <PlayerHead youtubeId={youtubeId} time={currentTime} onClose={onClose} />
        {embedError ? <EmbedFailed youtubeId={youtubeId} /> : <div className="rp-frame" ref={containerRef} />}

        {chapters.length > 0 ? (
          <div className="rp-chapter">
            <div className="rp-chapter-row">
              <div aria-live="polite" className="rp-chapter-now">
                <span>
                  {String(shownChapter + 1).padStart(2, "0")} / {String(chapters.length).padStart(2, "0")}
                </span>
                <span>{chapters[shownChapter].title}</span>
              </div>
              <button
                type="button"
                className="btn btn-icon"
                aria-label="Previous chapter"
                disabled={embedError || shownChapter === 0}
                onClick={() => jumpToChapter(shownChapter - 1)}
              >
                <ChevronLeftIcon />
              </button>
              <button
                type="button"
                className="btn btn-icon"
                aria-label="Next chapter"
                disabled={embedError || shownChapter >= chapters.length - 1}
                onClick={() => jumpToChapter(shownChapter + 1)}
              >
                <ChevronRightIcon />
              </button>
            </div>
            <div role="group" aria-label="Chapters on the timeline" className="rp-timeline">
              {chapters.map((c, i) => {
                const length = Math.max(1, (chapters[i + 1]?.start ?? end) - c.start);
                const state = i < chapterIndex ? "is-past" : i === chapterIndex ? "is-current" : "";
                return (
                  <button
                    key={i}
                    type="button"
                    className={state}
                    style={{ flexGrow: length }}
                    aria-label={`Chapter ${i + 1}, ${c.title}, ${formatClock(c.start)}`}
                    aria-current={i === chapterIndex ? "true" : undefined}
                    disabled={embedError}
                    onClick={() => jumpToChapter(i)}
                  >
                    <span />
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="tx-h" className="rp-transcript">
        <div className="rp-head">
          <h2 id="tx-h" className="label">
            Transcript
          </h2>
          <span className="rp-count">
            {segments.length.toLocaleString()} lines · {words.toLocaleString()} words
          </span>
        </div>

        <form
          role="search"
          aria-label="Search transcript"
          className="rp-search"
          onSubmit={(e) => {
            e.preventDefault();
            jumpToHit(hitPos + (hits.length && currentHit >= 0 ? 1 : 0));
          }}
        >
          <label>
            <MagnifierIcon size={15} />
            <span className="sr-only">Search transcript</span>
            <input
              type="search"
              placeholder="Search transcript"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  jumpToHit(hitPos + 1);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  jumpToHit(hitPos - 1);
                }
              }}
            />
            <span aria-live="polite" className="rp-hits">
              {query.trim() ? (hits.length ? `${Math.min(hitPos + 1, hits.length)}/${hits.length}` : "0/0") : ""}
            </span>
          </label>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Previous match"
            disabled={!hits.length}
            onClick={() => jumpToHit(hitPos - 1)}
          >
            <ChevronUpIcon />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Next match"
            disabled={!hits.length}
            onClick={() => jumpToHit(hitPos + 1)}
          >
            <ChevronDownIcon />
          </button>
        </form>
        <p className="rp-hint">
          {embedError
            ? "The player is unavailable; a line opens YouTube at its time."
            : "Follows playback. Scrolling pauses that for 3 s. A line plays from its time."}
        </p>

        <div className="rp-pane" ref={paneRef} onWheel={markScrolled} onTouchMove={markScrolled}>
          {segments.map((seg, i) => {
            const chapter = chapterStarts.get(i);
            const parts = splitMatches(seg.t, query);
            const body = (
              <>
                <span className="rp-time">{formatClock(seg.s)}</span>
                <span className="rp-text">
                  {parts.map((part, j) =>
                    part.match ? (
                      <mark key={j} className={i === currentHit ? "is-current" : undefined}>
                        {part.text}
                      </mark>
                    ) : (
                      part.text
                    ),
                  )}
                </span>
              </>
            );
            return (
              <div key={i}>
                {chapter !== undefined ? (
                  <div className="rp-divider">
                    <span>{String(chapter + 1).padStart(2, "0")}</span>
                    <span>{chapters[chapter].title}</span>
                  </div>
                ) : null}
                {embedError ? (
                  <a
                    ref={(el) => {
                      rowRefs.current[i] = el;
                    }}
                    className="rp-line"
                    href={`https://youtube.com/watch?v=${youtubeId}&t=${Math.floor(seg.s)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {body}
                  </a>
                ) : (
                  <button
                    ref={(el) => {
                      rowRefs.current[i] = el;
                    }}
                    type="button"
                    className="rp-line"
                    aria-current={i === activeIndex ? "true" : undefined}
                    onClick={() => seekTo(seg.s)}
                  >
                    {body}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
