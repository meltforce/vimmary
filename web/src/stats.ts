import type { DailyCount } from "./api.ts";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** `2026-11-29` for a local date; the server's daily series uses the same form. */
function isoDay(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * The last `days` days ending today, one entry each. The server lists only
 * days on which something was added; a chart of those alone would close the
 * gaps and show thirty bars for what may be a quiet month.
 */
export function fillDays(daily: DailyCount[], today: Date, days = 30): DailyCount[] {
  const byDay = new Map(daily.map((d) => [d.date.slice(0, 10), d.count]));
  const out: DailyCount[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = isoDay(d);
    out.push({ date: key, count: byDay.get(key) ?? 0 });
  }
  return out;
}

/** The weekday with the most additions, or a dash for an empty series. */
export function busiestWeekday(daily: DailyCount[]): string {
  const byDay = new Array<number>(7).fill(0);
  let any = false;
  for (const d of daily) {
    if (d.count <= 0) continue;
    any = true;
    // Noon, so the date does not slip a day in a timezone west of UTC.
    byDay[new Date(`${d.date.slice(0, 10)}T12:00:00`).getDay()] += d.count;
  }
  if (!any) return "—";
  return WEEKDAYS[byDay.indexOf(Math.max(...byDay))];
}

/** Hours from one hour on, minutes below. */
export function hoursLabel(hours: number): string {
  return hours >= 1 ? `${hours.toFixed(0)} h` : `${Math.round(hours * 60)} min`;
}

/** 3.0k, 1.5M: the form the reader's footer uses for token counts. */
export function compactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
