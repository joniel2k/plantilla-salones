import { DateTime } from 'luxon';
import type { Interval } from './availability';

export type LocalRange = { opens: string; closes: string }; // "09:00", "17:00"

/** ISO weekday (1 = Monday) of a local date string "2026-12-21". */
export function weekdayOf(day: string, tz: string) {
  return DateTime.fromISO(day, { zone: tz }).weekday;
}

/** Converts local "HH:mm" ranges on a given local day into epoch intervals in the salon zone. */
export function toIntervals(day: string, tz: string, ranges: LocalRange[]): Interval[] {
  return ranges.map((r) => ({
    start: DateTime.fromISO(`${day}T${r.opens}`, { zone: tz }).toMillis(),
    end: DateTime.fromISO(`${day}T${r.closes}`, { zone: tz }).toMillis(),
  }));
}

export function intersect(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const x of a)
    for (const y of b) {
      const s = Math.max(x.start, y.start);
      const e = Math.min(x.end, y.end);
      if (e > s) out.push({ start: s, end: e });
    }
  return out.sort((p, q) => p.start - q.start);
}

export function dayBounds(day: string, tz: string): Interval {
  const d = DateTime.fromISO(day, { zone: tz }).startOf('day');
  return { start: d.toMillis(), end: d.plus({ days: 1 }).toMillis() };
}

export function todayIn(tz: string) {
  return DateTime.now().setZone(tz).toISODate()!;
}

export function addDays(day: string, n: number, tz: string) {
  return DateTime.fromISO(day, { zone: tz }).plus({ days: n }).toISODate()!;
}

export function localDayOf(ms: number, tz: string) {
  return DateTime.fromMillis(ms, { zone: tz }).toISODate()!;
}

export function formatTime(ms: number | Date, tz: string, locale: string) {
  const dt = typeof ms === 'number' ? DateTime.fromMillis(ms) : DateTime.fromJSDate(ms);
  return dt.setZone(tz).setLocale(locale).toLocaleString(DateTime.TIME_SIMPLE);
}

export function formatDate(ms: number | Date, tz: string, locale: string) {
  const dt = typeof ms === 'number' ? DateTime.fromMillis(ms) : DateTime.fromJSDate(ms);
  return dt.setZone(tz).setLocale(locale).toFormat('ccc d LLL');
}

export function formatDateTime(ms: number | Date, tz: string, locale: string) {
  return `${formatDate(ms, tz, locale)} · ${formatTime(ms, tz, locale)}`;
}

/** Local "HH:mm" + day to epoch ms. */
export function localToMs(day: string, hhmm: string, tz: string) {
  return DateTime.fromISO(`${day}T${hhmm}`, { zone: tz }).toMillis();
}

/** Current instant. A function so server components read the request time explicitly. */
export const nowMs = () => Date.now();
