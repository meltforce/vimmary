import { Link } from "react-router-dom";
import type { Video } from "../api.ts";
import { clock, shortDate } from "../display.ts";
import { languageLabel } from "../library.ts";
import { formatLength } from "../reader.ts";
import { dayHeading, readLine, teaserOf } from "../today.ts";
import Thumb from "./Thumb.tsx";

/** Where a row opens: the reading view, under the route of its source. */
export function readerPath(row: Pick<Video, "id" | "source">): string {
  return `/${row.source === "podcast" ? "podcast" : "video"}/${row.id}`;
}

function typeLabel(row: Pick<Video, "source">): string {
  return row.source === "podcast" ? "Podcast" : "Video";
}

function artLabel(row: Pick<Video, "source">): string {
  return row.source === "podcast" ? "Podcast cover" : "Video thumbnail";
}

/** A finished summary nobody opened yet. A row still in the queue is not
 * unread, it is not there yet. */
function isUnread(row: Pick<Video, "status" | "read_at">): boolean {
  return row.status === "completed" && !row.read_at;
}

/** The mono label of a day group, with the hairline running to the right. */
export function DayLabel({ at }: { at: string }) {
  return <h2 className="rule-label feed-day">{dayHeading(at)}</h2>;
}

/**
 * One row of a feed, the whole of it one link: artwork, a meta line (unread
 * dot, channel, type, a podcast's length, read state), title, teaser.
 */
export function FeedRow({ row, library }: { row: Video; /** The Library's denser row: it also says the date and a language other than English. */ library?: boolean }) {
  const unread = isUnread(row);
  const teaser = teaserOf(row);
  const meta = [typeLabel(row)];
  if (row.source === "podcast" && row.duration_seconds) meta.push(formatLength(row.duration_seconds));
  if (library) {
    meta.push(shortDate(row.created_at));
    const lang = (row.language ?? "").toLowerCase().split("-")[0];
    if (lang && lang !== "en" && lang !== "same") meta.push(languageLabel(lang));
  }
  if (row.status === "completed") meta.push(unread ? "unread" : "read");

  return (
    <Link to={readerPath(row)} className={library ? "feed-row is-compact" : "feed-row"}>
      <Thumb
        className="feed-row-art"
        source={row.source}
        src={row.thumbnail_url}
        label={artLabel(row)}
        durationSeconds={row.source === "podcast" ? undefined : row.duration_seconds}
        small
      />
      <div className="feed-row-text">
        <div className="feed-row-meta">
          {unread ? <span className="unread-dot" aria-hidden /> : null}
          <span className="feed-channel">{row.channel || "Unknown channel"}</span>
          <span>· {meta.join(" · ")}</span>
        </div>
        <h3>{row.title || row.youtube_id || "Untitled"}</h3>
      </div>
      {teaser ? <p className="feed-row-teaser">{teaser}</p> : null}
    </Link>
  );
}

/**
 * The newest summary, promoted: larger artwork, the whole "in short" text,
 * two topics at most and the chapters and read-time line.
 */
export function FeedLead({ row }: { row: Video }) {
  const unread = isUnread(row);
  const teaser = teaserOf(row);
  const topics = (row.metadata?.topics ?? []).slice(0, 2);
  const line = readLine(row);

  return (
    <Link to={readerPath(row)} className="lead-item">
      <Thumb
        className="lead-item-art"
        source={row.source}
        src={row.thumbnail_url}
        label={artLabel(row)}
        durationSeconds={row.duration_seconds}
      />
      <div className="lead-item-text">
        <div className="lead-item-meta">
          {unread ? <span className="unread-dot is-lg" aria-hidden /> : null}
          <span className="feed-channel">{row.channel || "Unknown channel"}</span>
          <span aria-hidden>·</span>
          <span>{typeLabel(row)}</span>
          <span aria-hidden>·</span>
          <span>added {clock(row.created_at)}</span>
          {unread ? <span className="sr-only">, unread</span> : null}
        </div>
        <h2>{row.title || row.youtube_id || "Untitled"}</h2>
        {teaser ? <p>{teaser}</p> : null}
        {topics.length > 0 || line ? (
          <div className="lead-item-foot">
            {topics.map((t) => (
              <span key={t} className="chip is-sm">
                {t}
              </span>
            ))}
            {line ? <span className="lead-item-read">{line}</span> : null}
          </div>
        ) : null}
      </div>
    </Link>
  );
}
