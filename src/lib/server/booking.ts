import 'server-only';
import {
  placeAt,
  slotsForDay,
  loadByStaff,
  unionAnyStaff,
  staffKey,
  resourceKey,
  type BusyMap,
  type Resource,
  type Rules,
  type Segment,
  type Slot,
  type StaffCandidate,
} from '../engine/availability';
import { addDays, dayBounds, intersect, localDayOf, todayIn, toIntervals, weekdayOf } from '../engine/time';
import { all, batch, bool, first, isClash, qs, run, uuid } from './db';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

type CtxStaff = { id: string; adjust: number; hours: Map<number, { opens: string; closes: string }[]> };

export type BookingContext = {
  salonId: string;
  tz: string;
  rules: Rules;
  holdMin: number;
  bookAheadDays: number;
  segments: Segment[];
  staff: CtxStaff[];
  resources: Resource[];
  busy: BusyMap;
  opening: Map<number, { opens: string; closes: string }[]>;
  exceptions: Map<string, { closed: boolean; opens: string | null; closes: string | null }>;
};

export type SlotOut = { start: string; end: string; staffId: string };

const out = (s: Slot): SlotOut => ({
  start: new Date(s.start).toISOString(),
  end: new Date(s.end).toISOString(),
  staffId: s.staffId,
});

/** Releases holds whose time ran out. Runs before every read and inside every write batch. */
const EXPIRE_SQL = `update appointments set status = 'expired' where salon_id = ? and status = 'held' and hold_expires_at < ?`;
const expireStmt = (salonId: string): [string, ...unknown[]] => [EXPIRE_SQL, salonId, Date.now()];

export async function expireHolds(salonId: string) {
  await run(EXPIRE_SQL, salonId, Date.now());
}

type SettingsRow = {
  timezone: string;
  granularity_min: number;
  hold_min: number;
  book_ahead_days: number;
  release_rest: number;
  max_gap_min: number;
  buffer_min: number;
};

export async function loadContext(opts: {
  salonId: string;
  serviceId: string;
  staffId?: string | null;
  fromMs: number;
  toMs: number;
  excludeAppointmentId?: string | null;
}): Promise<BookingContext> {
  const { salonId, serviceId } = opts;
  await expireHolds(salonId);

  const [settings, segRows, staffRows, resRows, openRows, excRows, busyRows] = await Promise.all([
    first<SettingsRow>(
      `select s.timezone, st.granularity_min, st.hold_min, st.book_ahead_days, st.release_rest, st.max_gap_min, st.buffer_min
       from salons s join salon_settings st on st.salon_id = s.id where s.id = ?`,
      salonId,
    ),
    all<{ position: number; duration_min: number; uses_staff: number; resource_kind: Segment['resourceKind']; is_rest: number }>(
      `select sg.position, sg.duration_min, sg.uses_staff, sg.resource_kind, sg.is_rest
       from service_segments sg join services s on s.id = sg.service_id
       where s.id = ? and s.salon_id = ? order by sg.position`,
      serviceId,
      salonId,
    ),
    all<{ id: string; adjust: number }>(
      `select st.id, ss.duration_adjust_min adjust from staff st
       join staff_services ss on ss.staff_id = st.id and ss.service_id = ?
       where st.salon_id = ? and st.active = 1 ${opts.staffId ? 'and st.id = ?' : ''}`,
      serviceId,
      salonId,
      ...(opts.staffId ? [opts.staffId] : []),
    ),
    all<Resource>(`select id, kind from resources where salon_id = ? and active = 1 order by name, id`, salonId),
    all<{ weekday: number; opens: string; closes: string }>(`select weekday, opens, closes from opening_hours where salon_id = ?`, salonId),
    all<{ day: string; closed: number; opens: string | null; closes: string | null }>(
      `select day, closed, opens, closes from opening_exceptions where salon_id = ?`,
      salonId,
    ),
    // Busy: every active occupancy of the salon in range (appointments, holds and blocks alike).
    all<{ staff_id: string | null; resource_id: string | null; s: number; e: number }>(
      `select staff_id, resource_id, start_ms s, end_ms e from occupancies
       where salon_id = ? and active = 1 and start_ms < ? and end_ms > ?
       ${opts.excludeAppointmentId ? 'and (appointment_id is null or appointment_id <> ?)' : ''}`,
      salonId,
      opts.toMs,
      opts.fromMs,
      ...(opts.excludeAppointmentId ? [opts.excludeAppointmentId] : []),
    ),
  ]);
  if (!settings) throw new Error('salon not found');

  const staffIds = staffRows.map((s) => s.id);
  const hourRows = staffIds.length
    ? await all<{ staff_id: string; weekday: number; starts: string; ends: string }>(
        `select staff_id, weekday, starts, ends from staff_hours where staff_id in (${qs(staffIds.length)})`,
        ...staffIds,
      )
    : [];

  const busy: BusyMap = new Map();
  for (const r of busyRows) {
    const k = r.staff_id ? staffKey(r.staff_id) : resourceKey(r.resource_id!);
    const list = busy.get(k) ?? [];
    list.push({ start: r.s, end: r.e });
    busy.set(k, list);
  }

  const opening = new Map<number, { opens: string; closes: string }[]>();
  for (const o of openRows) opening.set(o.weekday, [...(opening.get(o.weekday) ?? []), o]);

  return {
    salonId,
    tz: settings.timezone,
    rules: {
      granularityMin: settings.granularity_min,
      releaseRest: bool(settings.release_rest),
      maxGapMin: settings.max_gap_min,
      bufferMin: settings.buffer_min,
    },
    holdMin: settings.hold_min,
    bookAheadDays: settings.book_ahead_days,
    segments: segRows.map((s) => ({
      position: s.position,
      durationMin: s.duration_min,
      usesStaff: bool(s.uses_staff),
      resourceKind: s.resource_kind,
      isRest: bool(s.is_rest),
    })),
    staff: staffRows.map((s) => {
      const hours = new Map<number, { opens: string; closes: string }[]>();
      for (const h of hourRows.filter((x) => x.staff_id === s.id))
        hours.set(h.weekday, [...(hours.get(h.weekday) ?? []), { opens: h.starts, closes: h.ends }]);
      return { id: s.id, adjust: s.adjust, hours };
    }),
    resources: resRows,
    busy,
    opening,
    exceptions: new Map(excRows.map((e) => [e.day, { ...e, closed: bool(e.closed) }])),
  };
}

function salonOpenIntervals(ctx: BookingContext, day: string) {
  const exc = ctx.exceptions.get(day);
  if (exc?.closed) return [];
  if (exc?.opens && exc.closes) return toIntervals(day, ctx.tz, [{ opens: exc.opens, closes: exc.closes }]);
  return toIntervals(day, ctx.tz, ctx.opening.get(weekdayOf(day, ctx.tz)) ?? []);
}

function candidatesFor(ctx: BookingContext, day: string): StaffCandidate[] {
  const open = salonOpenIntervals(ctx, day);
  const wd = weekdayOf(day, ctx.tz);
  return ctx.staff.map((s) => ({
    id: s.id,
    durationAdjustMin: s.adjust,
    shifts: intersect(open, toIntervals(day, ctx.tz, s.hours.get(wd) ?? [])),
  }));
}

export function horizonOf(ctx: BookingContext, now = Date.now()) {
  return now + ctx.bookAheadDays * DAY;
}

/** Free slots for one day. With no stylist chosen, one option per time, least loaded stylist. */
export function computeDay(ctx: BookingContext, day: string, opts: { any: boolean; now?: number }) {
  const now = opts.now ?? Date.now();
  const staff = candidatesFor(ctx, day);
  const slots = slotsForDay({
    segments: ctx.segments,
    staff,
    resources: ctx.resources,
    busy: ctx.busy,
    rules: ctx.rules,
    now,
    horizon: horizonOf(ctx, now),
  });
  if (!opts.any) return slots;
  const load = loadByStaff(
    ctx.busy,
    staff.map((s) => s.id),
    dayBounds(day, ctx.tz),
  );
  return unionAnyStaff(slots, load);
}

async function salonTz(salonId: string) {
  const s = await first<{ timezone: string; book_ahead_days: number }>(
    `select s.timezone, st.book_ahead_days from salons s join salon_settings st on st.salon_id = s.id where s.id = ?`,
    salonId,
  );
  if (!s) throw new Error('salon not found');
  return s;
}

export async function getAvailability(opts: {
  salonId: string;
  serviceId: string;
  staffId?: string | null;
  day: string;
  excludeAppointmentId?: string | null;
}) {
  const salon = await salonTz(opts.salonId);
  const { start } = dayBounds(opts.day, salon.timezone);
  const horizonDays = salon.book_ahead_days + 1;
  // Load the requested day and what follows in one go, to suggest the next 3 slots.
  const ctx = await loadContext({
    ...opts,
    fromMs: start - DAY,
    toMs: Math.max(start + 2 * DAY, Date.now() + (horizonDays + 1) * DAY),
  });
  const any = !opts.staffId;
  const slots = computeDay(ctx, opts.day, { any });
  let next: SlotOut[] = [];
  if (!slots.length) {
    const today = todayIn(ctx.tz);
    for (let i = 1, d = addDays(opts.day, 1, ctx.tz); next.length < 3 && i <= horizonDays; i++, d = addDays(d, 1, ctx.tz)) {
      if (d < today) continue;
      next = next.concat(computeDay(ctx, d, { any }).slice(0, 3 - next.length).map(out));
    }
  }
  return { tz: ctx.tz, slots: slots.map(out), next };
}

/** Days (local dates) from today to the booking limit, flagged when they have at least one slot. */
export async function getOpenDays(opts: { salonId: string; serviceId: string; staffId?: string | null; excludeAppointmentId?: string | null }) {
  const salon = await salonTz(opts.salonId);
  const now = Date.now();
  const ctx = await loadContext({ ...opts, fromMs: now - DAY, toMs: now + (salon.book_ahead_days + 2) * DAY });
  const today = todayIn(ctx.tz);
  const days: { day: string; open: boolean }[] = [];
  for (let i = 0; i <= ctx.bookAheadDays; i++) {
    const d = addDays(today, i, ctx.tz);
    days.push({ day: d, open: computeDay(ctx, d, { any: !opts.staffId, now }).length > 0 });
  }
  return days;
}

type Actor = { userId: string | null; role: 'client' | 'stylist' | 'manager' | null };

/**
 * Occupancy inserts, guarded by the appointment still being live so a move that races a
 * cancellation never leaves orphan rows. The trigger in the database rejects any overlap.
 */
function occupancyInserts(salonId: string, appointmentId: string, slot: Slot): [string, ...unknown[]][] {
  return slot.placements.map((p) => [
    `insert into occupancies (salon_id, appointment_id, staff_id, resource_id, start_ms, end_ms)
     select ?, ?, ?, ?, ?, ? where exists (select 1 from appointments where id = ?
       and status in ('held','confirmed','in_progress','pending_placement'))`,
    salonId,
    appointmentId,
    p.staffId ?? null,
    p.resourceId ?? null,
    p.start,
    p.end,
    appointmentId,
  ]);
}

/** Finds a valid placement for an exact start, trying the least loaded stylist first when none is chosen. */
function findPlacement(ctx: BookingContext, start: number, opts: { force: boolean; now: number }) {
  const day = localDayOf(start, ctx.tz);
  const cands = candidatesFor(ctx, day);
  const load = loadByStaff(
    ctx.busy,
    cands.map((c) => c.id),
    dayBounds(day, ctx.tz),
  );
  cands.sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0));
  if (!opts.force) {
    if (start > horizonOf(ctx, opts.now)) return null;
    // Must be one of the offered starts (grid, shift, opening hours, not in the past).
    const offered = computeDay(ctx, day, { any: false, now: opts.now });
    for (const c of cands) {
      const s = offered.find((o) => o.start === start && o.staffId === c.id);
      if (s) return s;
    }
    return null;
  }
  for (const c of cands) {
    const s = placeAt(start, c, ctx.segments, ctx.resources, ctx.busy, ctx.rules, { ignoreShift: true });
    if (s) return s;
  }
  return null;
}

export type HoldResult =
  | { ok: true; appointmentId: string; holdToken: string | null; expiresAt: string | null; staffId: string }
  | { ok: false; reason: 'unavailable' | 'clash'; next: SlotOut[] };

function randomToken() {
  const b = new Uint8Array(18);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Creates an appointment with all its occupancies in one atomic batch.
 * Web bookings start as `held` (hold_min minutes); staff bookings go straight to `confirmed`.
 */
export async function createAppointment(p: {
  salonId: string;
  serviceId: string;
  staffId?: string | null;
  start: number;
  origin: 'web' | 'phone' | 'walk_in';
  status: 'held' | 'confirmed';
  client: { userId?: string | null; name: string; email?: string | null; phone?: string | null };
  actor: Actor;
  force?: boolean;
  clientNote?: string | null;
  internalNote?: string | null;
  styleItemId?: string | null;
}): Promise<HoldResult> {
  const now = Date.now();
  const ctx = await loadContext({
    salonId: p.salonId,
    serviceId: p.serviceId,
    staffId: p.staffId,
    fromMs: p.start - 2 * DAY,
    toMs: p.start + 2 * DAY,
  });
  const force = !!p.force && (p.actor.role === 'manager' || p.actor.role === 'stylist');
  const slot = findPlacement(ctx, p.start, { force, now });
  const alternatives = async () =>
    (await getAvailability({ salonId: p.salonId, serviceId: p.serviceId, staffId: p.staffId, day: localDayOf(p.start, ctx.tz) })).slots
      .filter((s) => new Date(s.start).getTime() > p.start)
      .slice(0, 3);
  if (!slot) return { ok: false, reason: 'unavailable', next: await alternatives() };

  const id = uuid();
  const holdToken = p.status === 'held' ? randomToken() : null;
  const expiresAt = p.status === 'held' ? now + ctx.holdMin * MIN : null;
  try {
    await batch([
      expireStmt(p.salonId),
      [
        `insert into appointments (id, salon_id, client_user_id, client_name, client_email, client_phone, staff_id, service_id,
           starts_at, ends_at, status, origin, created_by, hold_expires_at, hold_token, client_note, internal_note, style_item_id, forced)
         values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, p.salonId, p.client.userId ?? null, p.client.name, p.client.email ?? null, p.client.phone ?? null,
        slot.staffId, p.serviceId, slot.start, slot.end, p.status, p.origin, p.actor.userId, expiresAt, holdToken,
        p.clientNote ?? null, p.internalNote ?? null, p.styleItemId ?? null, force,
      ],
      ...occupancyInserts(p.salonId, id, slot),
      ...(p.status === 'confirmed' || force
        ? [
            auditStmt(p.salonId, p.actor.userId, 'appointment', id, force ? 'create_forced' : 'create', null, {
              start: slot.start,
              staffId: slot.staffId,
              origin: p.origin,
            }),
          ]
        : []),
    ]);
    return {
      ok: true,
      appointmentId: id,
      holdToken,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      staffId: slot.staffId,
    };
  } catch (e) {
    if (isClash(e)) return { ok: false, reason: 'clash', next: await alternatives() };
    throw e;
  }
}

/** Turns a live hold into a confirmed appointment for the signed-in client. */
export async function confirmHold(p: {
  salonId: string;
  appointmentId: string;
  holdToken: string;
  user: { id: string; name: string; email: string | null; phone: string | null };
  clientNote?: string | null;
}) {
  const changed = await run(
    `update appointments set status = 'confirmed', client_user_id = ?,
       client_name = coalesce(nullif(?, ''), client_name), client_email = ?, client_phone = coalesce(?, client_phone),
       hold_token = null, hold_expires_at = null, client_note = coalesce(?, client_note)
     where id = ? and salon_id = ? and status = 'held' and hold_token = ? and hold_expires_at > ?`,
    p.user.id, p.user.name, p.user.email, p.user.phone, p.clientNote ?? null,
    p.appointmentId, p.salonId, p.holdToken, Date.now(),
  );
  if (changed) await run(`insert or ignore into memberships (user_id, salon_id, role) values (?, ?, 'client')`, p.user.id, p.salonId);
  return changed > 0;
}

export async function releaseHold(salonId: string, appointmentId: string, holdToken: string) {
  await run(
    `update appointments set status = 'expired' where id = ? and salon_id = ? and status = 'held' and hold_token = ?`,
    appointmentId, salonId, holdToken,
  );
}

export type MoveResult =
  | { ok: true }
  | { ok: false; reason: 'unavailable' | 'clash' | 'not_found' | 'window' | 'note' | 'signin' };

/**
 * Moves an appointment (reschedule, staff move, or placing a pending one) atomically:
 * the old occupancies are released only if the new ones fit.
 */
export async function moveAppointment(p: {
  salonId: string;
  appointmentId: string;
  start: number;
  staffId?: string | null;
  actor: Actor;
  note?: string | null;
  force?: boolean;
}): Promise<MoveResult> {
  const appt = await first<{ service_id: string; staff_id: string | null; starts_at: number | null; status: string }>(
    `select service_id, staff_id, starts_at, status from appointments where id = ? and salon_id = ?`,
    p.appointmentId, p.salonId,
  );
  if (!appt || !['confirmed', 'pending_placement', 'held'].includes(appt.status)) return { ok: false, reason: 'not_found' };

  const now = Date.now();
  const ctx = await loadContext({
    salonId: p.salonId,
    serviceId: appt.service_id,
    staffId: p.staffId,
    fromMs: p.start - 2 * DAY,
    toMs: p.start + 2 * DAY,
    excludeAppointmentId: p.appointmentId,
  });
  const force = !!p.force && (p.actor.role === 'manager' || p.actor.role === 'stylist');
  const slot = findPlacement(ctx, p.start, { force, now });
  if (!slot) return { ok: false, reason: 'unavailable' };
  try {
    await batch([
      [`delete from occupancies where appointment_id = ?`, p.appointmentId],
      ...occupancyInserts(p.salonId, p.appointmentId, slot),
      [
        `update appointments set starts_at = ?, ends_at = ?, staff_id = ?, preferred_day = null, reminder_sent_at = null,
           status = case when status = 'pending_placement' then 'confirmed' else status end,
           manager_note = coalesce(?, manager_note), forced = (forced or ?)
         where id = ? and status in ('confirmed','pending_placement','held')`,
        slot.start, slot.end, slot.staffId, p.note ?? null, force, p.appointmentId,
      ],
      auditStmt(
        p.salonId, p.actor.userId, 'appointment', p.appointmentId,
        appt.status === 'pending_placement' ? 'place' : 'move',
        { start: appt.starts_at, staffId: appt.staff_id },
        { start: slot.start, staffId: slot.staffId, forced: force },
        p.note ?? null,
      ),
    ]);
  } catch (e) {
    if (isClash(e)) return { ok: false, reason: 'clash' };
    throw e;
  }
  const now2 = await first<{ starts_at: number }>(`select starts_at from appointments where id = ?`, p.appointmentId);
  return now2?.starts_at === slot.start ? { ok: true } : { ok: false, reason: 'not_found' };
}

export async function cancelAppointment(p: { salonId: string; appointmentId: string; actor: Actor; reason?: string | null }) {
  const changed = await run(
    `update appointments set status = 'cancelled', cancel_reason = ?
     where id = ? and salon_id = ? and status in ('held','confirmed','pending_placement')`,
    p.reason ?? null, p.appointmentId, p.salonId,
  );
  if (changed) await batch([auditStmt(p.salonId, p.actor.userId, 'appointment', p.appointmentId, 'cancel', null, null, p.reason ?? null)]);
  return changed > 0;
}

const TRANSITIONS: Record<string, string[]> = {
  confirm: ['held'],
  start: ['confirmed'],
  complete: ['in_progress', 'confirmed'],
  no_show: ['confirmed'],
};
const TARGET: Record<string, string> = { confirm: 'confirmed', start: 'in_progress', complete: 'completed', no_show: 'no_show' };

export async function setStatus(p: { salonId: string; appointmentId: string; action: string; actor: Actor }) {
  const from = TRANSITIONS[p.action];
  if (!from) return false;
  const changed = await run(
    `update appointments set status = ? where id = ? and salon_id = ? and status in (${qs(from.length)})`,
    TARGET[p.action], p.appointmentId, p.salonId, ...from,
  );
  if (changed) await batch([auditStmt(p.salonId, p.actor.userId, 'appointment', p.appointmentId, p.action, null, null)]);
  return changed > 0;
}

/** Lengthens or shortens the stylist's last block of an appointment. Never allows an overlap. */
export async function adjustDuration(p: { salonId: string; appointmentId: string; deltaMin: number; actor: Actor; note?: string | null }) {
  const appt = await first<{ starts_at: number; ends_at: number }>(
    `select starts_at, ends_at from appointments where id = ? and salon_id = ? and status in ('confirmed','in_progress')`,
    p.appointmentId, p.salonId,
  );
  if (!appt) return { ok: false as const, reason: 'not_found' as const };
  const occ = await first<{ id: number; s: number; e: number }>(
    `select id, start_ms s, end_ms e from occupancies where appointment_id = ? and staff_id is not null order by end_ms desc limit 1`,
    p.appointmentId,
  );
  if (!occ) return { ok: false as const, reason: 'not_found' as const };
  const d = p.deltaMin * MIN;
  if (occ.e + d <= occ.s || appt.ends_at + d <= appt.starts_at) return { ok: false as const, reason: 'unavailable' as const };
  try {
    await batch([
      [`update occupancies set end_ms = ? where id = ? and end_ms = ?`, occ.e + d, occ.id, occ.e],
      [`update appointments set ends_at = ? where id = ? and ends_at = ?`, appt.ends_at + d, p.appointmentId, appt.ends_at],
      auditStmt(p.salonId, p.actor.userId, 'appointment', p.appointmentId, 'adjust_duration',
        { end: appt.ends_at }, { end: appt.ends_at + d, deltaMin: p.deltaMin }, p.note ?? null),
    ]);
    return { ok: true as const };
  } catch (e) {
    if (isClash(e)) return { ok: false as const, reason: 'clash' as const };
    throw e;
  }
}

export async function createBlock(p: {
  salonId: string;
  staffId?: string | null;
  resourceId?: string | null;
  start: number;
  end: number;
  kind: 'break' | 'block' | 'closure';
  reason?: string | null;
  actor: Actor;
}) {
  if (p.end <= p.start) return { ok: false as const, reason: 'unavailable' as const };
  const id = uuid();
  try {
    await batch([
      expireStmt(p.salonId),
      [
        `insert into blocks (id, salon_id, staff_id, resource_id, starts_at, ends_at, kind, reason, created_by) values (?,?,?,?,?,?,?,?,?)`,
        id, p.salonId, p.staffId ?? null, p.resourceId ?? null, p.start, p.end, p.kind, p.reason ?? null, p.actor.userId,
      ],
      [
        `insert into occupancies (salon_id, block_id, staff_id, resource_id, start_ms, end_ms) values (?,?,?,?,?,?)`,
        p.salonId, id, p.staffId ?? null, p.resourceId ?? null, p.start, p.end,
      ],
      auditStmt(p.salonId, p.actor.userId, 'block', id, 'create', null, { start: p.start, end: p.end, kind: p.kind }),
    ]);
    return { ok: true as const, id };
  } catch (e) {
    if (isClash(e)) return { ok: false as const, reason: 'clash' as const };
    throw e;
  }
}

export async function deleteBlock(p: { salonId: string; blockId: string; staffId?: string | null; actor: Actor }) {
  const changed = await run(
    `delete from blocks where id = ? and salon_id = ? ${p.staffId ? 'and staff_id = ?' : ''}`,
    p.blockId, p.salonId, ...(p.staffId ? [p.staffId] : []),
  );
  if (changed) await batch([auditStmt(p.salonId, p.actor.userId, 'block', p.blockId, 'delete', null, null)]);
  return changed > 0;
}

export async function createPending(p: {
  salonId: string;
  serviceId: string;
  staffId?: string | null;
  preferredDay: string;
  origin: 'phone' | 'walk_in' | 'web';
  client: { userId?: string | null; name: string; email?: string | null; phone?: string | null };
  actor: Actor;
  internalNote?: string | null;
}) {
  const id = uuid();
  await batch([
    [
      `insert into appointments (id, salon_id, client_user_id, client_name, client_email, client_phone, staff_id, service_id,
         status, origin, created_by, preferred_day, internal_note)
       values (?,?,?,?,?,?,?,?, 'pending_placement', ?,?,?,?)`,
      id, p.salonId, p.client.userId ?? null, p.client.name, p.client.email ?? null, p.client.phone ?? null,
      p.staffId ?? null, p.serviceId, p.origin, p.actor.userId, p.preferredDay, p.internalNote ?? null,
    ],
    auditStmt(p.salonId, p.actor.userId, 'appointment', id, 'create_pending', null, { preferredDay: p.preferredDay }),
  ]);
  return id;
}

/** After something is freed: which pending appointments now have a slot on their preferred day. */
export async function pendingThatFit(salonId: string) {
  const { timezone } = await salonTz(salonId);
  const pend = await all<{ id: string; service_id: string; staff_id: string | null; preferred_day: string }>(
    `select id, service_id, staff_id, preferred_day from appointments
     where salon_id = ? and status = 'pending_placement' and preferred_day >= ?`,
    salonId, todayIn(timezone),
  );
  const fits: string[] = [];
  for (const a of pend) {
    const av = await getAvailability({ salonId, serviceId: a.service_id, staffId: a.staff_id, day: a.preferred_day });
    if (av.slots.length) fits.push(a.id);
  }
  return fits;
}

export function auditStmt(
  salonId: string,
  actor: string | null,
  entity: string,
  entityId: string,
  action: string,
  before: unknown,
  after: unknown,
  note: string | null = null,
): [string, ...unknown[]] {
  return [
    `insert into audit_log (salon_id, actor_user_id, entity, entity_id, action, before, after, note) values (?,?,?,?,?,?,?,?)`,
    salonId, actor, entity, entityId, action,
    before == null ? null : JSON.stringify(before),
    after == null ? null : JSON.stringify(after),
    note,
  ];
}
