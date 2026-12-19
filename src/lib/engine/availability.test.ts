import { describe, expect, it } from 'vitest';
import {
  adjustSegments,
  placeAt,
  slotsForDay,
  unionAnyStaff,
  loadByStaff,
  staffKey,
  resourceKey,
  type BusyMap,
  type Rules,
  type Segment,
  type StaffCandidate,
} from './availability';

const M = 60_000;
const T = (h: number, m = 0) => Date.UTC(2027, 0, 4, h, m); // a Monday, UTC for simplicity

const rules: Rules = { granularityMin: 15, releaseRest: false, maxGapMin: 0, bufferMin: 0 };
const cut: Segment[] = [{ position: 1, durationMin: 30, usesStaff: true, resourceKind: null, isRest: false }];
const washCut: Segment[] = [
  { position: 1, durationMin: 10, usesStaff: true, resourceKind: 'wash', isRest: false },
  { position: 2, durationMin: 30, usesStaff: true, resourceKind: null, isRest: false },
];
const color: Segment[] = [
  { position: 1, durationMin: 30, usesStaff: true, resourceKind: null, isRest: false },
  { position: 2, durationMin: 30, usesStaff: true, resourceKind: null, isRest: true },
  { position: 3, durationMin: 10, usesStaff: true, resourceKind: 'wash', isRest: false },
  { position: 4, durationMin: 20, usesStaff: true, resourceKind: null, isRest: false },
];
const ana: StaffCandidate = { id: 'ana', shifts: [{ start: T(9), end: T(17) }], durationAdjustMin: 0 };
const ben: StaffCandidate = { id: 'ben', shifts: [{ start: T(9), end: T(17) }], durationAdjustMin: 0 };
const wash = { id: 'w1', kind: 'wash' as const };
const nails = { id: 'n1', kind: 'nails' as const };

function busy(entries: [string, number, number][]): BusyMap {
  const m: BusyMap = new Map();
  for (const [k, s, e] of entries) m.set(k, [...(m.get(k) ?? []), { start: s, end: e }]);
  return m;
}

describe('placeAt', () => {
  it('places a simple cut inside the shift', () => {
    const s = placeAt(T(9), ana, cut, [], new Map(), rules)!;
    expect(s.end - s.start).toBe(30 * M);
    expect(s.placements).toEqual([{ segmentPosition: -1, staffId: 'ana', start: T(9), end: T(9, 30) }]);
  });

  it('rejects a start that would end after the shift', () => {
    expect(placeAt(T(16, 45), ana, cut, [], new Map(), rules)).toBeNull();
  });

  it('books the wash area only for the short wash segment', () => {
    const s = placeAt(T(10), ana, washCut, [wash], new Map(), rules)!;
    const w = s.placements.find((p) => p.resourceId)!;
    expect([w.start, w.end]).toEqual([T(10), T(10, 10)]);
  });

  it('refuses when the shared wash area is taken', () => {
    const b = busy([[resourceKey('w1'), T(10), T(10, 10)]]);
    expect(placeAt(T(10), ana, washCut, [wash], b, rules)).toBeNull();
    // The other stylist cannot wash at that time either.
    expect(placeAt(T(10), ben, washCut, [wash], b, rules)).toBeNull();
  });

  it('can wait for the wash area when max gap allows it', () => {
    const b = busy([[resourceKey('w1'), T(10, 25), T(10, 35)]]);
    const seg: Segment[] = [cut[0], { position: 2, durationMin: 10, usesStaff: true, resourceKind: 'wash', isRest: false }];
    expect(placeAt(T(10), ana, seg, [wash], b, rules)).toBeNull();
    const s = placeAt(T(10), ana, seg, [wash], b, { ...rules, maxGapMin: 5 })!;
    const w = s.placements.find((p) => p.resourceId)!;
    expect(w.start).toBe(T(10, 35));
    // The stylist stays with the client during the wait: one merged block.
    expect(s.placements.filter((p) => p.staffId)).toEqual([
      { segmentPosition: -1, staffId: 'ana', start: T(10), end: T(10, 45) },
    ]);
  });

  it('keeps the stylist busy during colour rest by default', () => {
    const s = placeAt(T(9), ana, color, [wash], new Map(), rules)!;
    expect(s.placements.filter((p) => p.staffId)).toHaveLength(1);
    expect(s.end - s.start).toBe(90 * M);
  });

  it('frees the stylist during the rest when the salon enables it', () => {
    const r = { ...rules, releaseRest: true };
    const s = placeAt(T(9), ana, color, [wash], new Map(), r)!;
    const staffBlocks = s.placements.filter((p) => p.staffId);
    expect(staffBlocks.map((p) => [p.start, p.end])).toEqual([
      [T(9), T(9, 30)],
      [T(10), T(10, 30)],
    ]);
    // A 30 min cut fits in that rest gap.
    const b = busy(s.placements.map((p) => [p.staffId ? staffKey(p.staffId) : resourceKey(p.resourceId!), p.start, p.end]));
    expect(placeAt(T(9, 30), ana, cut, [wash], b, r)).not.toBeNull();
    expect(placeAt(T(9, 30), ana, cut, [wash], b, rules)).not.toBeNull(); // rules only matter for the new service
  });

  it('applies the stylist duration adjustment to the main work segment', () => {
    const segs = adjustSegments(washCut, 10);
    expect(segs.map((s) => s.durationMin)).toEqual([10, 40]);
  });

  it('adds a cleanup buffer to the stylist only', () => {
    const s = placeAt(T(9), ana, cut, [], new Map(), { ...rules, bufferMin: 10 })!;
    expect(s.end).toBe(T(9, 30));
    expect(s.placements[0].end).toBe(T(9, 40));
  });

  it('lets two manicures run only if there are two nail stations', () => {
    const mani: Segment[] = [{ position: 1, durationMin: 45, usesStaff: true, resourceKind: 'nails', isRest: false }];
    const b = busy([[resourceKey('n1'), T(11), T(11, 45)]]);
    expect(placeAt(T(11), ben, mani, [nails], b, rules)).toBeNull();
    expect(placeAt(T(11), ben, mani, [nails, { id: 'n2', kind: 'nails' }], b, rules)).not.toBeNull();
  });
});

describe('slotsForDay', () => {
  it('skips past times and respects the horizon', () => {
    const slots = slotsForDay({
      segments: cut,
      staff: [ana],
      resources: [],
      busy: new Map(),
      rules,
      now: T(15, 5),
      horizon: T(16),
    });
    expect(slots.map((s) => s.start)).toEqual([T(15, 15), T(15, 30), T(15, 45), T(16)]);
  });

  it('removes slots that clash with blocks and other bookings', () => {
    const b = busy([[staffKey('ana'), T(9), T(16)]]);
    const slots = slotsForDay({ segments: cut, staff: [ana], resources: [], busy: b, rules, now: 0, horizon: Infinity });
    expect(slots.map((s) => s.start)).toEqual([T(16), T(16, 15), T(16, 30)]);
  });

  it('"any stylist" picks the least loaded one', () => {
    const b = busy([[staffKey('ana'), T(13), T(16)]]);
    const slots = slotsForDay({ segments: cut, staff: [ana, ben], resources: [], busy: b, rules, now: 0, horizon: Infinity });
    const load = loadByStaff(b, ['ana', 'ben'], { start: T(0), end: T(23, 59) });
    const any = unionAnyStaff(slots, load);
    expect(any.find((s) => s.start === T(9))!.staffId).toBe('ben');
    expect(any.find((s) => s.start === T(13))!.staffId).toBe('ben');
  });
});
