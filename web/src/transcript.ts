// Pure transcript-player logic, kept out of the components so it is testable
// the way display.ts is.

import type { TranscriptSegment } from "./api.ts";

/** Index of the segment playing at `time`: the last segment whose start is at
 * or before it, -1 before the first. Binary search — the caller polls this
 * several times a second over thousands of segments. */
export function findActiveIndex(segments: TranscriptSegment[], time: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].s <= time) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/** Indices of the segments whose text contains the query, case-insensitive.
 * An empty or whitespace query matches nothing rather than everything. */
export function searchSegments(segments: TranscriptSegment[], query: string): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].t.toLowerCase().includes(q)) hits.push(i);
  }
  return hits;
}

/** `m:ss` under an hour, `h:mm:ss` above — the tabular form the .cue time
 * column expects, unlike formatDuration's prose form ("1h 2m"). */
export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

/** A chapter the player can jump to: it has a start time. */
export interface TimedChapter {
  title: string;
  start: number;
}

/** Index of the chapter playing at `time`, -1 before the first. */
export function findChapterIndex(chapters: TimedChapter[], time: number): number {
  let current = -1;
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].start <= time) current = i;
  }
  return current;
}

/**
 * For each chapter, the index of the first transcript line at or after its
 * start, so the chapter's heading can be put before that line. A chapter
 * that starts after the last line gets none.
 */
export function chapterLineStarts(segments: TranscriptSegment[], chapters: TimedChapter[]): Map<number, number> {
  const starts = new Map<number, number>();
  let line = 0;
  chapters.forEach((chapter, index) => {
    while (line < segments.length && segments[line].s + 0.001 < chapter.start) line++;
    if (line < segments.length && !starts.has(line)) starts.set(line, index);
  });
  return starts;
}

/** A line split around the matches of a query, for highlighting. */
export function splitMatches(text: string, query: string): { text: string; match: boolean }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [{ text, match: false }];
  const lower = text.toLowerCase();
  const parts: { text: string; match: boolean }[] = [];
  let pos = 0;
  for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, pos)) {
    if (at > pos) parts.push({ text: text.slice(pos, at), match: false });
    parts.push({ text: text.slice(at, at + q.length), match: true });
    pos = at + q.length;
  }
  if (pos < text.length) parts.push({ text: text.slice(pos), match: false });
  return parts;
}
