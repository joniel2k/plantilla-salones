'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { all, first, run, uuid } from '@/lib/server/db';
import { getRoles, getUser, homeFor, myStaffId, requestCode, signOut, verifyCode } from '@/lib/server/auth';
import { getSalonBySlug, getSettings, type Locale } from '@/lib/server/salon';
import {
  cancelAppointment,
  confirmHold,
  createAppointment,
  createPending,
  getAvailability,
  getOpenDays,
  moveAppointment,
  pendingThatFit,
  releaseHold,
} from '@/lib/server/booking';
import { notifyAppointment, notifyPendingFits } from '@/lib/server/notify';

async function salonOr404(slug: string) {
  const s = await getSalonBySlug(slug);
  if (!s) throw new Error('salon not found');
  return s;
}

async function origin() {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const proto = h.get('x-forwarded-proto') ?? 'https';
  return process.env.APP_URL ?? `${proto}://${host}`;
}

async function base(slug: string) {
  return (await headers()).get('x-salon-base') ?? `/s/${slug}`;
}

/** Who is acting, with their roles in this salon. */
async function actorIn(salonId: string) {
  const user = await getUser();
  if (!user) return { user: null, roles: [] as string[], role: null as null };
  const roles = await getRoles(user.id, salonId);
  const role = roles.includes('manager') ? 'manager' : roles.includes('stylist') ? 'stylist' : roles.includes('client') ? 'client' : null;
  return { user, roles, role: role as 'manager' | 'stylist' | 'client' | null };
}

async function afterFreed(salonId: string) {
  after(async () => {
    const fits = await pendingThatFit(salonId);
    if (fits.length) await notifyPendingFits(salonId, fits);
  });
}

// ───────────── Language and session ─────────────

export async function setLanguage(form: FormData) {
  const lang = form.get('lang') === 'es' ? 'es' : 'en';
  (await cookies()).set('lang', lang, { path: '/', maxAge: 365 * 86400, sameSite: 'lax' });
  const user = await getUser();
  if (user) await run(`update users set locale = ? where id = ?`, lang, user.id);
  revalidatePath('/', 'layout');
}

export async function signOutAction(form: FormData) {
  await signOut();
  redirect(`${await base(String(form.get('slug')))}/`);
}

export type AuthState = { step: 'email' | 'code'; email?: string; devCode?: string; error?: string };

export async function authAction(_prev: AuthState, form: FormData): Promise<AuthState> {
  const slug = String(form.get('slug'));
  const salon = await salonOr404(slug);
  const email = String(form.get('email') ?? '');
  const lang = ((await cookies()).get('lang')?.value ?? salon.default_locale) as Locale;
  if (form.get('code') == null) {
    const r = await requestCode(email, salon.name, lang);
    if (!r.ok) return { step: 'email', email, error: r.reason === 'rate' ? 'auth.rate' : 'auth.invalidEmail' };
    return { step: 'code', email, devCode: r.devCode };
  }
  const user = await verifyCode(email, String(form.get('code')));
  if (!user) return { step: 'code', email, error: 'auth.invalid' };
  if (!user.locale) await run(`update users set locale = ? where id = ?`, lang, user.id);
  const roles = await getRoles(user.id, salon.id);
  if (!roles.length) {
    await run(`insert or ignore into memberships (user_id, salon_id, role) values (?, ?, 'client')`, user.id, salon.id);
  }
  const next = String(form.get('next') ?? '');
  const b = await base(slug);
  if (next === 'reservar') redirect(`${b}/reservar?resume=1`);
  if (next && /^[a-z/-]+$/.test(next)) {
    // Only go back to a shell the person is allowed into.
    if (next.startsWith('admin') && !roles.includes('manager')) redirect(`${b}${homeFor(roles)}`);
    if (next.startsWith('staff') && !roles.some((r) => r === 'stylist' || r === 'manager')) redirect(`${b}${homeFor(roles)}`);
    redirect(`${b}/${next}`);
  }
  redirect(`${b}${homeFor(roles.length ? roles : ['client'])}`);
}

// ───────────── Availability (used by every booking flow) ─────────────

export async function fetchDays(slug: string, serviceId: string, staffId: string | null, excludeId?: string | null) {
  const salon = await salonOr404(slug);
  return getOpenDays({ salonId: salon.id, serviceId, staffId, excludeAppointmentId: excludeId });
}

export async function fetchSlots(slug: string, serviceId: string, staffId: string | null, day: string, excludeId?: string | null) {
  const salon = await salonOr404(slug);
  return getAvailability({ salonId: salon.id, serviceId, staffId, day, excludeAppointmentId: excludeId });
}

// ───────────── Client booking: hold → sign in → confirm ─────────────

const HOLD_COOKIE = 'hold';

export async function holdSlot(slug: string, p: { serviceId: string; staffId: string | null; start: string; styleItemId?: string | null }) {
  const salon = await salonOr404(slug);
  const user = await getUser();
  const jar = await cookies();
  // One live hold per visitor: release the previous one.
  const prev = jar.get(HOLD_COOKIE)?.value?.split('.');
  if (prev?.length === 2) await releaseHold(salon.id, prev[0], prev[1]);
  const r = await createAppointment({
    salonId: salon.id,
    serviceId: p.serviceId,
    staffId: p.staffId,
    start: new Date(p.start).getTime(),
    origin: 'web',
    status: 'held',
    client: { userId: user?.id ?? null, name: user?.name || user?.email || '—', email: user?.email ?? null, phone: user?.phone ?? null },
    actor: { userId: user?.id ?? null, role: 'client' },
    styleItemId: p.styleItemId ?? null,
  });
  if (r.ok) {
    jar.set(HOLD_COOKIE, `${r.appointmentId}.${r.holdToken}`, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 30 * 60 });
  }
  return r;
}

export async function currentHold(slug: string) {
  const salon = await salonOr404(slug);
  const v = (await cookies()).get(HOLD_COOKIE)?.value?.split('.');
  if (v?.length !== 2) return null;
  const a = await first<{ id: string; service_id: string; staff_id: string; starts_at: number; hold_expires_at: number }>(
    `select id, service_id, staff_id, starts_at, hold_expires_at from appointments
     where id = ? and salon_id = ? and status = 'held' and hold_token = ? and hold_expires_at > ?`,
    v[0], salon.id, v[1], Date.now(),
  );
  return a
    ? { id: a.id, serviceId: a.service_id, staffId: a.staff_id, start: new Date(a.starts_at).toISOString(), expiresAt: new Date(a.hold_expires_at).toISOString() }
    : null;
}

export async function confirmHeld(slug: string, note: string | null) {
  const salon = await salonOr404(slug);
  const user = await getUser();
  if (!user) return { ok: false as const, reason: 'signin' as const };
  const jar = await cookies();
  const v = jar.get(HOLD_COOKIE)?.value?.split('.');
  if (v?.length !== 2) return { ok: false as const, reason: 'expired' as const };
  const ok = await confirmHold({
    salonId: salon.id,
    appointmentId: v[0],
    holdToken: v[1],
    user: { id: user.id, name: user.name, email: user.email, phone: user.phone },
    clientNote: note?.slice(0, 500) || null,
  });
  jar.delete(HOLD_COOKIE);
  if (!ok) return { ok: false as const, reason: 'expired' as const };
  const o = await origin();
  after(() => notifyAppointment(v[0], 'confirmed', { by: 'client', baseUrl: o }));
  return { ok: true as const, appointmentId: v[0] };
}

export async function releaseHeld(slug: string) {
  const salon = await salonOr404(slug);
  const jar = await cookies();
  const v = jar.get(HOLD_COOKIE)?.value?.split('.');
  if (v?.length === 2) await releaseHold(salon.id, v[0], v[1]);
  jar.delete(HOLD_COOKIE);
}

/** Client's own appointment: allowed only up to `cancel_until_hours` before its start. */
async function ownWithinWindow(salonId: string, userId: string, appointmentId: string) {
  const settings = await getSettings(salonId);
  const a = await first<{ starts_at: number }>(
    `select starts_at from appointments where id = ? and salon_id = ? and client_user_id = ? and status = 'confirmed'`,
    appointmentId, salonId, userId,
  );
  if (!a) return false;
  return a.starts_at - Date.now() >= settings.cancel_until_hours * 3_600_000;
}

export async function cancelMine(form: FormData) {
  const slug = String(form.get('slug'));
  const id = String(form.get('id'));
  const salon = await salonOr404(slug);
  const user = await getUser();
  if (!user || !(await ownWithinWindow(salon.id, user.id, id))) return;
  if (await cancelAppointment({ salonId: salon.id, appointmentId: id, actor: { userId: user.id, role: 'client' }, reason: null })) {
    const o = await origin();
    after(() => notifyAppointment(id, 'cancelled', { by: 'client', baseUrl: o }));
    await afterFreed(salon.id);
  }
  revalidatePath(`/s/${slug}/mis-citas`);
}

export async function rescheduleMine(slug: string, id: string, start: string, staffId: string | null) {
  const salon = await salonOr404(slug);
  const user = await getUser();
  if (!user) return { ok: false as const, reason: 'signin' as const };
  if (!(await ownWithinWindow(salon.id, user.id, id))) return { ok: false as const, reason: 'window' as const };
  const r = await moveAppointment({ salonId: salon.id, appointmentId: id, start: new Date(start).getTime(), staffId, actor: { userId: user.id, role: 'client' } });
  if (r.ok) {
    const o = await origin();
    after(() => notifyAppointment(id, 'moved', { by: 'client', baseUrl: o }));
    await afterFreed(salon.id);
  }
  return r;
}

// ───────────── Profile ─────────────

export async function saveProfile(form: FormData) {
  const user = await getUser();
  if (!user) return;
  const name = String(form.get('name') ?? '').slice(0, 80);
  const phone = String(form.get('phone') ?? '').slice(0, 30) || null;
  const locale = form.get('locale') === 'es' ? 'es' : 'en';
  await run(`update users set name = ?, phone = ?, locale = ? where id = ?`, name, phone, locale, user.id);
  (await cookies()).set('lang', locale, { path: '/', maxAge: 365 * 86400, sameSite: 'lax' });
  revalidatePath('/', 'layout');
}

export async function deleteAccount(form: FormData) {
  const slug = String(form.get('slug'));
  const user = await getUser();
  if (!user) return;
  const future = await all<{ id: string; salon_id: string }>(
    `update appointments set status = 'cancelled', cancel_reason = 'account deleted'
     where client_user_id = ? and status in ('held','confirmed') and starts_at > ? returning id, salon_id`,
    user.id, Date.now(),
  );
  await run(`update appointments set client_email = null, client_phone = null, client_name = '—' where client_user_id = ?`, user.id);
  await run(`delete from users where id = ?`, user.id);
  for (const f of future) await afterFreed(f.salon_id);
  await signOut();
  redirect(`${await base(slug)}/`);
}

export async function savePushSubscription(sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  const user = await getUser();
  if (!user || !sub?.endpoint?.startsWith('https://')) return false;
  const ua = (await headers()).get('user-agent')?.slice(0, 200) ?? null;
  await run(
    `insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) values (?,?,?,?,?)
     on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    user.id, sub.endpoint, sub.keys.p256dh, sub.keys.auth, ua,
  );
  return true;
}

export async function acceptConsent(slug: string, version: string) {
  const salon = await salonOr404(slug);
  const user = await getUser();
  if (!user) return false;
  await run(`insert into consents (user_id, salon_id, kind, text_version) values (?, ?, 'visual_consult', ?)`, user.id, salon.id, version.slice(0, 20));
  return true;
}

// ───────────── Staff and manager booking ─────────────

type StaffBooking = {
  serviceId: string;
  staffId: string | null;
  start: string;
  origin: 'phone' | 'walk_in';
  client: { userId?: string | null; name: string; email?: string | null; phone?: string | null };
  force?: boolean;
  note?: string | null;
};

async function staffActor(slug: string) {
  const salon = await salonOr404(slug);
  const a = await actorIn(salon.id);
  if (!a.user || (a.role !== 'manager' && a.role !== 'stylist')) throw new Error('forbidden');
  const ownStaffId = await myStaffId(a.user.id, salon.id);
  return { salon, user: a.user, role: a.role, ownStaffId };
}

export async function staffCreate(slug: string, p: StaffBooking) {
  const { salon, user, role, ownStaffId } = await staffActor(slug);
  // A stylist books for themself; the manager for anyone.
  const staffId = role === 'manager' ? p.staffId : ownStaffId;
  if (!staffId && role !== 'manager') return { ok: false as const, reason: 'unavailable' as const, next: [] };
  const clientUserId = await ensureClient(salon.id, p.client);
  const r = await createAppointment({
    salonId: salon.id,
    serviceId: p.serviceId,
    staffId,
    start: new Date(p.start).getTime(),
    origin: p.origin,
    status: 'confirmed',
    client: { ...p.client, userId: clientUserId },
    actor: { userId: user.id, role },
    force: p.force,
    internalNote: p.note ?? null,
  });
  if (r.ok) {
    const o = await origin();
    after(() => notifyAppointment(r.appointmentId, 'confirmed', { by: role, baseUrl: o }));
  }
  return r;
}

export async function staffPending(slug: string, p: Omit<StaffBooking, 'start' | 'force'> & { preferredDay: string }) {
  const { salon, user, role, ownStaffId } = await staffActor(slug);
  const clientUserId = await ensureClient(salon.id, p.client);
  const id = await createPending({
    salonId: salon.id,
    serviceId: p.serviceId,
    staffId: role === 'manager' ? p.staffId : ownStaffId,
    preferredDay: p.preferredDay,
    origin: p.origin,
    client: { ...p.client, userId: clientUserId },
    actor: { userId: user.id, role },
    internalNote: p.note ?? null,
  });
  return { ok: true as const, appointmentId: id };
}

/** Links a phone/walk-in client to an account when an email is given, so they see it in "My appointments". */
async function ensureClient(salonId: string, c: StaffBooking['client']) {
  if (c.userId) return c.userId;
  const email = c.email?.trim().toLowerCase();
  if (!email) return null;
  await run(
    `insert into users (id, email, name, phone) values (?,?,?,?)
     on conflict (email) do update set phone = coalesce(users.phone, excluded.phone),
       name = case when users.name = '' then excluded.name else users.name end`,
    uuid(), email, c.name, c.phone ?? null,
  );
  const u = (await first<{ id: string }>(`select id from users where email = ?`, email))!;
  await run(`insert or ignore into memberships (user_id, salon_id, role) values (?, ?, 'client')`, u.id, salonId);
  return u.id;
}

export async function searchClients(slug: string, q: string) {
  const { salon } = await staffActor(slug);
  const like = `%${q.trim().toLowerCase()}%`;
  if (q.trim().length < 2) return [];
  return all<{ id: string; name: string; email: string | null; phone: string | null }>(
    `select u.id, u.name, u.email, u.phone from users u join memberships m on m.user_id = u.id
     where m.salon_id = ? and m.role = 'client' and (lower(u.name) like ? or lower(u.email) like ? or u.phone like ?)
     order by u.name limit 8`,
    salon.id, like, like, like,
  );
}

/** Stylist moves own appointments (reason required); manager moves any (visible note required). */
export async function staffMove(slug: string, p: { id: string; start: string; staffId: string | null; note: string; force?: boolean }) {
  const { salon, user, role, ownStaffId } = await staffActor(slug);
  if (!p.note?.trim()) return { ok: false as const, reason: 'note' as const };
  if (role !== 'manager') {
    const a = await first(
      `select 1 from appointments where id = ? and salon_id = ?
       and (staff_id = ? or (status = 'pending_placement' and (staff_id is null or staff_id = ?)))`,
      p.id, salon.id, ownStaffId, ownStaffId,
    );
    if (!a) return { ok: false as const, reason: 'not_found' as const };
  }
  const staffId = role === 'manager' ? p.staffId : ownStaffId;
  const before = await first<{ status: string }>(`select status from appointments where id = ?`, p.id);
  const r = await moveAppointment({
    salonId: salon.id,
    appointmentId: p.id,
    start: new Date(p.start).getTime(),
    staffId,
    actor: { userId: user.id, role },
    note: p.note.trim().slice(0, 300),
    force: p.force,
  });
  if (r.ok) {
    const o = await origin();
    const ev = before?.status === 'pending_placement' ? 'confirmed' : 'moved';
    after(() => notifyAppointment(p.id, ev, { by: role, baseUrl: o }));
    await afterFreed(salon.id);
  }
  return r;
}
