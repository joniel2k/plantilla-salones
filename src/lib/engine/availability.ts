/**
 * Availability engine. Pure functions, no database access: the caller loads the data,
 * this module decides which start times are real. The database exclusion constraint
 * on `occupancies` is still the final word; this only avoids offering times that would fail.
 *
 * All instants are epoch milliseconds. Local times (opening hours, shifts) are converted
 * with the salon's time zone before calling in here (see ./time.ts).
 */

export type Interval = { start: number; end: number };

export type ResourceKind = 'wash' | 'nails' | 'other';

export type Segment = {
  position: number;
  durationMin: number;
  usesStaff: boolean;
  resourceKind: ResourceKind | null;
  isRest: boolean;
};

export type Rules = {
  granularityMin: number;
  releaseRest: boolean;
  maxGapMin: number;
  bufferMin: number;
};

export type StaffCandidate = {
  id: string;
  /** Shift for the day, already intersected with the salon's opening hours. */
  shifts: Interval[];
  durationAdjustMin: number;
};

export type Resource = { id: string; kind: ResourceKind };

/** Busy intervals keyed by `s:<staffId>` or `r:<resourceId>`. */
export type BusyMap = Map<string, Interval[]>;

export type Placement = {
  segmentPosition: number;
  staffId?: string;
  resourceId?: string;
  start: number;
  end: number;
};

export type Slot = {
  start: number;
  end: number;
  staffId: string;
  /** One entry per occupied unit; this is what gets written to `occupancies`. */
  placements: Placement[];
};

const MIN = 60_000;

export const staffKey = (id: string) => `s:${id}`;
export const resourceKey = (id: string) => `r:${id}`;

function overlaps(a: Interval, b: Interval) {
  return a.start < b.end && b.start < a.end;
}

function isFree(busy: BusyMap, key: string, iv: Interval) {
  const list = busy.get(key);
  if (!list) return true;
  for (const b of list) if (overlaps(b, iv)) return false;
  return true;
}

function inside(shifts: Interval[], iv: Interval) {
  return shifts.some((s) => s.start <= iv.start && iv.end <= s.end);
}

/**
 * Applies the stylist's duration adjustment to the last segment the stylist actively works on,
 * never to a rest segment or a shared area, and never below 5 minutes.
 */
export function adjustSegments(segments: Segment[], adjustMin: number): Segment[] {
  const sorted = [...segments].sort((a, b) => a.position - b.position);
  if (!adjustMin) return sorted;
  const idx = [...sorted].reverse().findIndex((s) => s.usesStaff && !s.isRest && !s.resourceKind);
  if (idx === -1) return sorted;
  const real = sorted.length - 1 - idx;
  return sorted.map((s, i) =>
    i === real ? { ...s, durationMin: Math.max(5, s.durationMin + adjustMin) } : s,
  );
}

export function totalDurationMin(segments: Segment[]) {
  return segments.reduce((a, s) => a + s.durationMin, 0);
}

/**
 * Tries to place a service starting at `start` for one stylist.
 * Returns the placements, or null if any segment does not fit.
 */
export function placeAt(
  start: number,
  staff: StaffCandidate,
  segments: Segment[],
  resources: Resource[],
  busy: BusyMap,
  rules: Rules,
  opts: { ignoreShift?: boolean } = {},
): Slot | null {
  const segs = adjustSegments(segments, staff.durationAdjustMin);
  const placements: Placement[] = [];
  // Stylist intervals, merged so a wait before a shared area keeps the stylist with the client.
  const staffIntervals: Interval[] = [];
  let cursor = start;

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const dur = seg.durationMin * MIN;
    const needsStaff = seg.usesStaff && !(seg.isRest && rules.releaseRest);
    const maxGap = seg.resourceKind && i > 0 ? rules.maxGapMin : 0;
    let placed = false;

    for (let gap = 0; gap <= maxGap; gap += 5) {
      const s = cursor + gap * MIN;
      const iv = { start: s, end: s + dur };
      const gapIv = { start: cursor, end: s };

      if (needsStaff || gap > 0) {
        const check = needsStaff ? { start: gap > 0 ? cursor : s, end: iv.end } : gapIv;
        if (!isFree(busy, staffKey(staff.id), check)) continue;
        if (!opts.ignoreShift && !inside(staff.shifts, check)) continue;
      }

      let resourceId: string | undefined;
      if (seg.resourceKind) {
        const unit = resources.find((r) => r.kind === seg.resourceKind && isFree(busy, resourceKey(r.id), iv));
        if (!unit) continue;
        resourceId = unit.id;
      }

      if (gap > 0) staffIntervals.push(gapIv);
      if (needsStaff) {
        staffIntervals.push(iv);
        placements.push({ segmentPosition: seg.position, staffId: staff.id, start: iv.start, end: iv.end });
      }
      if (resourceId) {
        placements.push({ segmentPosition: seg.position, resourceId, start: iv.start, end: iv.end });
      }
      cursor = iv.end;
      placed = true;
      break;
    }
    if (!placed) return null;
  }

  const end = cursor;
  // Whole appointment must fit inside the stylist's shift (client is in the salon).
  if (!opts.ignoreShift && !inside(staff.shifts, { start, end })) return null;

  // Cleanup buffer after the service keeps the stylist busy.
  if (rules.bufferMin > 0) {
    const b = { start: end, end: end + rules.bufferMin * MIN };
    if (!isFree(busy, staffKey(staff.id), b)) return null;
    staffIntervals.push(b);
  }

  // Merge stylist placements into continuous blocks so the DB gets fewer, cleaner rows.
  const merged = mergeIntervals(staffIntervals);
  const resourcePlacements = placements.filter((p) => p.resourceId);
  const staffPlacements: Placement[] = merged.map((iv) => ({
    segmentPosition: -1,
    staffId: staff.id,
    start: iv.start,
    end: iv.end,
  }));
  return { start, end, staffId: staff.id, placements: [...staffPlacements, ...resourcePlacements] };
}

export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
    else out.push({ ...iv });
  }
  return out;
}

/** Candidate start times for one stylist on one day. */
export function candidateStarts(
  shifts: Interval[],
  granularityMin: number,
  notBefore: number,
  notAfter: number,
): number[] {
  const step = granularityMin * MIN;
  const out: number[] = [];
  for (const sh of shifts) {
    // Align to the granularity grid of the shift start (shifts start on the grid in practice).
    let t = sh.start;
    if (t < notBefore) t = sh.start + Math.ceil((notBefore - sh.start) / step) * step;
    for (; t < sh.end && t <= notAfter; t += step) out.push(t);
  }
  return out;
}

export type DayQuery = {
  segments: Segment[];
  staff: StaffCandidate[];
  resources: Resource[];
  busy: BusyMap;
  rules: Rules;
  now: number;
  /** Last instant a booking may start (now + book_ahead_days). */
  horizon: number;
};

/** All free slots for a day, per stylist. */
export function slotsForDay(q: DayQuery): Slot[] {
  const out: Slot[] = [];
  for (const st of q.staff) {
    for (const t of candidateStarts(st.shifts, q.rules.granularityMin, q.now, q.horizon)) {
      const slot = placeAt(t, st, q.segments, q.resources, q.busy, q.rules);
      if (slot) out.push(slot);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Minutes each stylist is busy in the day: used to assign "any stylist" to the least loaded. */
export function loadByStaff(busy: BusyMap, staffIds: string[], day: Interval) {
  const load = new Map<string, number>();
  for (const id of staffIds) {
    let total = 0;
    for (const b of busy.get(staffKey(id)) ?? []) {
      const s = Math.max(b.start, day.start);
      const e = Math.min(b.end, day.end);
      if (e > s) total += e - s;
    }
    load.set(id, total / MIN);
  }
  return load;
}

/**
 * Collapses per-stylist slots into one option per start time ("any stylist"),
 * picking the stylist with the least load that day.
 */
export function unionAnyStaff(slots: Slot[], load: Map<string, number>): Slot[] {
  const best = new Map<number, Slot>();
  for (const s of slots) {
    const cur = best.get(s.start);
    if (!cur || (load.get(s.staffId) ?? 0) < (load.get(cur.staffId) ?? 0)) best.set(s.start, s);
  }
  return [...best.values()].sort((a, b) => a.start - b.start);
}
