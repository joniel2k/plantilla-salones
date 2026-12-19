/** Booking against the real schema and triggers, on a local SQLite that mimics D1. */
import { beforeAll, describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';
import { batch, first, all, run, setTestDb } from '@/lib/server/db';
import { localD1 } from './sqlite-d1';
import { seedEntries } from '../db/seed';
import { sendReminders } from '@/lib/server/notify';
import {
  createAppointment,
  confirmHold,
  cancelAppointment,
  moveAppointment,
  createBlock,
  getAvailability,
  adjustDuration,
  createPending,
  pendingThatFit,
} from '@/lib/server/booking';

const TZ = 'America/New_York';
let salonId: string;
let alex: string, sam: string, jordan: string;
let haircut: string, washCut: string, color: string, mani: string;
let day: string;
const at = (hhmm: string) => DateTime.fromISO(`${day}T${hhmm}`, { zone: TZ }).toMillis();
const manager = { userId: null, role: 'manager' as const };
const anon = { userId: null, role: null };
const client = (n: string) => ({ name: n, email: `${n}@x.test` });
const has = (slots: { start: string }[], ms: number) => slots.some((s) => new Date(s.start).getTime() === ms);

beforeAll(async () => {
  setTestDb(localD1());
  const r = seedEntries('itest');
  await batch(r.entries);
  salonId = r.salonId;
  [alex, sam, jordan] = r.staffIds;
  [haircut, washCut, , , color] = r.svcIds.hair;
  [mani] = r.svcIds.nails;
  // Next Tuesday (open 09:00–18:00), always in the future.
  let d = DateTime.now().setZone(TZ).plus({ days: 2 });
  while (d.weekday !== 2) d = d.plus({ days: 1 });
  day = d.toISODate()!;
});

describe('booking without clashes', () => {
  it('only one of several simultaneous bookings for the same stylist and time wins', async () => {
    const req = (n: string) =>
      createAppointment({ salonId, serviceId: haircut, staffId: alex, start: at('09:00'), origin: 'web', status: 'held', client: client(n), actor: anon });
    const results = await Promise.all([req('a'), req('b'), req('c')]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const lost = results.find((r) => !r.ok)!;
    if (!lost.ok) expect(lost.next.length).toBeGreaterThan(0);
  });

  it('the database itself rejects an overlapping row, whatever the app does', async () => {
    const a = await first<{ id: string }>(`select id from appointments where staff_id = ? and starts_at = ?`, alex, at('09:00'));
    await expect(
      run(`insert into occupancies (salon_id, appointment_id, staff_id, start_ms, end_ms) values (?,?,?,?,?)`, salonId, a!.id, alex, at('09:15'), at('09:45')),
    ).rejects.toThrow(/CLASH/);
  });

  it('under a burst of 12 requests for the same wash slot, exactly one wins', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        createAppointment({
          salonId, serviceId: washCut, staffId: i % 2 ? alex : sam, start: at('17:00'), origin: 'web', status: 'held',
          client: client(`burst${i}`), actor: anon,
        }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const rows = await all(`select 1 from occupancies where resource_id is not null and active = 1 and start_ms < ? and end_ms > ?`, at('17:10'), at('17:00'));
    expect(rows).toHaveLength(1);
  });

  it('a hold is confirmed only with its token and before it expires', async () => {
    const r = await createAppointment({ salonId, serviceId: haircut, staffId: alex, start: at('10:00'), origin: 'web', status: 'held', client: client('d'), actor: anon });
    if (!r.ok) throw new Error('hold failed');
    await run(`insert into users (id, email, name) values ('u-d', 'd@x.test', 'D')`);
    const user = { id: 'u-d', name: 'D', email: 'd@x.test', phone: null };
    expect(await confirmHold({ salonId, appointmentId: r.appointmentId, holdToken: 'wrong', user })).toBe(false);
    expect(await confirmHold({ salonId, appointmentId: r.appointmentId, holdToken: r.holdToken!, user })).toBe(true);
    const m = await first(`select 1 from memberships where user_id = 'u-d' and salon_id = ? and role = 'client'`, salonId);
    expect(m).toBeTruthy();
  });

  it('expired holds free the time again', async () => {
    const r = await createAppointment({ salonId, serviceId: haircut, staffId: alex, start: at('11:00'), origin: 'web', status: 'held', client: client('e'), actor: anon });
    if (!r.ok) throw new Error('hold failed');
    expect(has((await getAvailability({ salonId, serviceId: haircut, staffId: alex, day })).slots, at('11:00'))).toBe(false);
    await run(`update appointments set hold_expires_at = ? where id = ?`, Date.now() - 1000, r.appointmentId);
    expect(has((await getAvailability({ salonId, serviceId: haircut, staffId: alex, day })).slots, at('11:00'))).toBe(true);
    // A new booking can take it even though the old row is still there.
    const r2 = await createAppointment({ salonId, serviceId: haircut, staffId: alex, start: at('11:00'), origin: 'phone', status: 'confirmed', client: client('e2'), actor: manager });
    expect(r2.ok).toBe(true);
  });

  it('the shared wash area blocks a second stylist only for the wash segment', async () => {
    const a = await createAppointment({ salonId, serviceId: washCut, staffId: alex, start: at('13:00'), origin: 'phone', status: 'confirmed', client: client('f'), actor: manager });
    expect(a.ok).toBe(true);
    const b = await createAppointment({ salonId, serviceId: washCut, staffId: sam, start: at('13:00'), origin: 'phone', status: 'confirmed', client: client('g'), actor: manager });
    expect(b.ok).toBe(false);
    const c = await createAppointment({ salonId, serviceId: haircut, staffId: sam, start: at('13:00'), origin: 'walk_in', status: 'confirmed', client: client('h'), actor: manager });
    expect(c.ok).toBe(true);
    expect(has((await getAvailability({ salonId, serviceId: washCut, staffId: sam, day })).slots, at('13:30'))).toBe(true);
  });

  it('cancelling frees the stylist and the shared area', async () => {
    const r = await createAppointment({ salonId, serviceId: mani, staffId: jordan, start: at('15:00'), origin: 'web', status: 'confirmed', client: client('i'), actor: manager });
    if (!r.ok) throw new Error('booking failed');
    expect(has((await getAvailability({ salonId, serviceId: mani, staffId: jordan, day })).slots, at('15:00'))).toBe(false);
    await cancelAppointment({ salonId, appointmentId: r.appointmentId, actor: manager, reason: 'test' });
    expect(has((await getAvailability({ salonId, serviceId: mani, staffId: jordan, day })).slots, at('15:00'))).toBe(true);
  });

  it('moving is atomic: a failed move keeps the original time', async () => {
    const r = await createAppointment({ salonId, serviceId: haircut, staffId: sam, start: at('16:00'), origin: 'phone', status: 'confirmed', client: client('j'), actor: manager });
    if (!r.ok) throw new Error('booking failed');
    const bad = await moveAppointment({ salonId, appointmentId: r.appointmentId, start: at('13:00'), staffId: sam, actor: manager });
    expect(bad.ok).toBe(false);
    const occ = await all(`select 1 from occupancies where appointment_id = ? and active = 1`, r.appointmentId);
    expect(occ.length).toBeGreaterThan(0);
    const ok = await moveAppointment({ salonId, appointmentId: r.appointmentId, start: at('16:15'), staffId: sam, actor: manager, note: 'late' });
    expect(ok.ok).toBe(true);
    const a = await first<{ starts_at: number; manager_note: string }>(`select starts_at, manager_note from appointments where id = ?`, r.appointmentId);
    expect(a!.starts_at).toBe(at('16:15'));
    expect(a!.manager_note).toBe('late');
  });

  it('a break blocks bookings and cannot be placed on top of one', async () => {
    expect((await createBlock({ salonId, staffId: jordan, start: at('12:00'), end: at('13:00'), kind: 'break', actor: manager })).ok).toBe(true);
    const r = await createAppointment({ salonId, serviceId: mani, staffId: jordan, start: at('12:00'), origin: 'phone', status: 'confirmed', client: client('k'), actor: manager });
    expect(r.ok).toBe(false);
    expect((await createBlock({ salonId, staffId: alex, start: at('09:00'), end: at('09:30'), kind: 'block', actor: manager })).ok).toBe(false);
  });

  it('forcing ignores the shift but never the overlap rule', async () => {
    const base = { salonId, serviceId: haircut, staffId: alex, origin: 'phone' as const, status: 'confirmed' as const, client: client('l'), actor: manager };
    expect((await createAppointment({ ...base, start: at('18:00') })).ok).toBe(false);
    expect((await createAppointment({ ...base, start: at('18:00'), force: true })).ok).toBe(true);
    expect((await createAppointment({ ...base, start: at('09:00'), force: true })).ok).toBe(false);
  });

  it('a client cannot force', async () => {
    const r = await createAppointment({ salonId, serviceId: haircut, staffId: sam, start: at('19:00'), origin: 'web', status: 'held', client: client('z'), actor: { userId: null, role: 'client' }, force: true });
    expect(r.ok).toBe(false);
  });

  it('lengthening a cut is refused when it would run into the next booking', async () => {
    const a = await first<{ id: string }>(`select id from appointments where staff_id = ? and starts_at = ? and status = 'held'`, alex, at('09:00'));
    await run(`update appointments set status = 'confirmed' where id = ?`, a!.id);
    expect((await adjustDuration({ salonId, appointmentId: a!.id, deltaMin: 30, actor: manager })).ok).toBe(true);
    expect((await adjustDuration({ salonId, appointmentId: a!.id, deltaMin: 15, actor: manager })).ok).toBe(false);
  });

  it('a pending appointment is reported once there is room, then placed', async () => {
    const id = await createPending({ salonId, serviceId: color, staffId: alex, preferredDay: day, origin: 'phone', client: client('n'), actor: manager });
    expect(await pendingThatFit(salonId)).toContain(id);
    expect((await moveAppointment({ salonId, appointmentId: id, start: at('14:00'), staffId: alex, actor: manager })).ok).toBe(true);
    const a = await first<{ status: string }>(`select status from appointments where id = ?`, id);
    expect(a!.status).toBe('confirmed');
  });

  it('sends each 24 h reminder once', async () => {
    const soon = Date.now() + 3 * 3_600_000;
    await run(
      `insert into appointments (id, salon_id, client_name, client_email, staff_id, service_id, starts_at, ends_at, status, origin)
       values ('rem-1', ?, 'R', 'r@x.test', ?, ?, ?, ?, 'confirmed', 'phone')`,
      salonId, sam, haircut, soon, soon + 30 * 60_000,
    );
    expect(await sendReminders()).toBeGreaterThanOrEqual(1);
    const a = await first<{ reminder_sent_at: number | null }>(`select reminder_sent_at from appointments where id = 'rem-1'`);
    expect(a!.reminder_sent_at).toBeTruthy();
    const sent = await all(`select 1 from notifications where template = 'reminder' and email = 'r@x.test'`);
    expect(sent).toHaveLength(1);
    await sendReminders();
    expect(await all(`select 1 from notifications where template = 'reminder' and email = 'r@x.test'`)).toHaveLength(1);
  });

  it('every write left an audit trail', async () => {
    const n = await first<{ n: number }>(`select count(*) n from audit_log where salon_id = ?`, salonId);
    expect(n!.n).toBeGreaterThan(5);
  });
});
