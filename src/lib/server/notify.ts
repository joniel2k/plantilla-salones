import 'server-only';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { translate, type Key } from '@/i18n/dict';
import { formatDateTime, formatTime } from '../engine/time';
import { all, envVar, first, run } from './db';
import { sendMail } from './mail';
import { t10n, type L10n, type Locale } from './salon';

/**
 * Notices: PWA push first; email always for clients (free backup) and for staff only when
 * push did not reach them. Every attempt is logged in `notifications`.
 */
type Event = 'confirmed' | 'reminder' | 'moved' | 'cancelled' | 'staffNew' | 'pendingFits';
type Recipient = { userId: string | null; email: string | null; locale: Locale };

async function vapid() {
  const publicKey = await envVar('NEXT_PUBLIC_VAPID_PUBLIC_KEY');
  const privateKey = await envVar('VAPID_PRIVATE_KEY');
  if (!publicKey || !privateKey) return null;
  return { subject: (await envVar('VAPID_SUBJECT')) ?? 'mailto:admin@example.com', publicKey, privateKey };
}

async function pushTo(userId: string, payload: { title: string; body: string; url: string }) {
  const keys = await vapid();
  if (!keys) return false;
  const subs = await all<{ id: number; endpoint: string; p256dh: string; auth: string }>(
    `select id, endpoint, p256dh, auth from push_subscriptions where user_id = ?`,
    userId,
  );
  let delivered = false;
  for (const s of subs) {
    try {
      const req = await buildPushPayload(
        { data: JSON.stringify(payload), options: { ttl: 3600 * 24 } },
        { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.p256dh, auth: s.auth } },
        keys,
      );
      const res = await fetch(s.endpoint, req);
      if (res.status === 404 || res.status === 410) await run(`delete from push_subscriptions where id = ?`, s.id);
      else if (res.ok) delivered = true;
    } catch {
      // A broken subscription must not stop the other notices.
    }
  }
  return delivered;
}

async function deliver(
  salonId: string,
  to: Recipient,
  event: Event,
  vars: Record<string, string>,
  opts: { url: string; emailAlways: boolean; ics?: string; fromName?: string },
) {
  const title = translate(to.locale, `notif.${event}.title` as Key, vars);
  const body = translate(to.locale, `notif.${event}.body` as Key, vars).replace(/\s*\.\s*$/, '').trim();
  let pushed = false;
  if (to.userId) {
    pushed = await pushTo(to.userId, { title, body, url: opts.url });
    await run(
      `insert into notifications (salon_id, user_id, channel, template, payload, status, sent_at) values (?,?,?,?,?,?,?)`,
      salonId, to.userId, 'push', event, JSON.stringify(vars), pushed ? 'sent' : 'skipped', pushed ? Date.now() : null,
    );
  }
  if (to.email && (opts.emailAlways || !pushed)) {
    const r = await sendMail({ to: to.email, subject: title, text: `${body}\n\n${opts.url}`, ics: opts.ics }, opts.fromName);
    await run(
      `insert into notifications (salon_id, user_id, email, channel, template, payload, status, error, sent_at) values (?,?,?,?,?,?,?,?,?)`,
      salonId, to.userId, to.email, 'email', event, JSON.stringify(vars), r.ok ? 'sent' : 'failed', r.error ?? null, r.ok ? Date.now() : null,
    );
  }
}

function ics(a: { id: string; start: number; end: number; summary: string; location?: string }) {
  const f = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/[\\,;]/g, (m) => `\\${m}`).replace(/\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//salon-template//EN', 'BEGIN:VEVENT',
    `UID:${a.id}@salon-template`, `DTSTAMP:${f(Date.now())}`, `DTSTART:${f(a.start)}`, `DTEND:${f(a.end)}`,
    `SUMMARY:${esc(a.summary)}`, a.location ? `LOCATION:${esc(a.location)}` : '',
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean).join('\r\n');
}

async function salonUrl(slug: string, domain: string | null, baseUrl?: string) {
  if (domain) return `https://${domain}`;
  const root = await envVar('ROOT_DOMAIN');
  if (root) return `https://${slug}.${root}`;
  return `${baseUrl ?? (await envVar('APP_URL')) ?? ''}/s/${slug}`;
}

export async function notifyAppointment(
  appointmentId: string,
  event: 'confirmed' | 'reminder' | 'moved' | 'cancelled',
  opts: { by?: 'client' | 'stylist' | 'manager' | null; baseUrl?: string } = {},
) {
  const a = await first<{
    id: string; salon_id: string; starts_at: number; ends_at: number; client_name: string; client_email: string | null;
    client_user_id: string | null; client_locale: Locale | null; service_names: string; manager_note: string | null;
    cancel_reason: string | null; staff_user_id: string | null; staff_locale: Locale | null;
    timezone: string; default_locale: Locale; slug: string; domain: string | null; salon_name: string; contact: string;
  }>(
    `select a.id, a.salon_id, a.starts_at, a.ends_at, a.client_name, a.client_email, a.client_user_id,
       cu.locale client_locale, s.names service_names, a.manager_note, a.cancel_reason,
       st.user_id staff_user_id, su.locale staff_locale,
       sa.timezone, sa.default_locale, sa.slug, sa.domain, sa.name salon_name, sa.contact
     from appointments a join services s on s.id = a.service_id join salons sa on sa.id = a.salon_id
     left join users cu on cu.id = a.client_user_id
     left join staff st on st.id = a.staff_id left join users su on su.id = st.user_id
     where a.id = ?`,
    appointmentId,
  );
  if (!a || !a.starts_at) return;
  const names = JSON.parse(a.service_names) as L10n;
  const address = (JSON.parse(a.contact || '{}') as { address?: string }).address;
  const url = await salonUrl(a.slug, a.domain, opts.baseUrl);
  const varsFor = (locale: Locale) => ({
    service: t10n(names, locale),
    when: formatDateTime(a.starts_at, a.timezone, locale),
    time: formatTime(a.starts_at, a.timezone, locale),
    client: a.client_name,
    note: event === 'cancelled' ? (a.cancel_reason ?? '') : (a.manager_note ?? ''),
  });
  const clientLocale = a.client_locale ?? a.default_locale;
  const calendar =
    event === 'confirmed' || event === 'moved'
      ? ics({ id: a.id, start: a.starts_at, end: a.ends_at, summary: `${a.salon_name}: ${t10n(names, clientLocale)}`, location: address })
      : undefined;

  // Client: push + email, except for changes they made themselves (a booking they confirm still gets its receipt).
  if (opts.by !== 'client' || event === 'confirmed') {
    await deliver(a.salon_id, { userId: a.client_user_id, email: a.client_email, locale: clientLocale }, event, varsFor(clientLocale), {
      url: `${url}/mis-citas`, emailAlways: true, ics: calendar, fromName: a.salon_name,
    });
  }
  // Stylist: push for new, moved and cancelled (not reminders, not their own changes).
  if (event !== 'reminder' && a.staff_user_id && opts.by !== 'stylist') {
    const l = a.staff_locale ?? a.default_locale;
    await deliver(a.salon_id, { userId: a.staff_user_id, email: null, locale: l }, event === 'confirmed' ? 'staffNew' : event, varsFor(l), {
      url: `${url}/staff/cita/${a.id}`, emailAlways: false,
    });
  }
  // Manager: when a stylist moved or cancelled.
  if ((event === 'moved' || event === 'cancelled') && opts.by === 'stylist') {
    await notifyManagers(a.salon_id, event, varsFor, `${url}/admin/agenda`);
  }
}

async function notifyManagers(salonId: string, event: Event, varsFor: (l: Locale) => Record<string, string>, url: string) {
  const managers = await all<{ id: string; email: string | null; locale: Locale | null; default_locale: Locale }>(
    `select u.id, u.email, u.locale, s.default_locale from memberships m join users u on u.id = m.user_id
     join salons s on s.id = m.salon_id where m.salon_id = ? and m.role = 'manager' and m.active = 1`,
    salonId,
  );
  for (const m of managers) {
    const l = m.locale ?? m.default_locale;
    await deliver(salonId, { userId: m.id, email: m.email, locale: l }, event, varsFor(l), { url, emailAlways: false });
  }
}

export async function notifyPendingFits(salonId: string, appointmentIds: string[], baseUrl?: string) {
  for (const id of appointmentIds) {
    const a = await first<{ client_name: string; names: string; slug: string; domain: string | null }>(
      `select a.client_name, s.names, sa.slug, sa.domain from appointments a join services s on s.id = a.service_id
       join salons sa on sa.id = a.salon_id where a.id = ?`,
      id,
    );
    if (!a) continue;
    const names = JSON.parse(a.names) as L10n;
    await notifyManagers(salonId, 'pendingFits', (l) => ({ client: a.client_name, service: t10n(names, l) }),
      `${await salonUrl(a.slug, a.domain, baseUrl)}/admin/panel`);
  }
}

/** Daily or hourly job: 24 h reminders for confirmed appointments not yet reminded. */
export async function sendReminders(now = Date.now()) {
  const due = await all<{ id: string }>(
    `select id from appointments where status = 'confirmed' and reminder_sent_at is null and starts_at > ? and starts_at <= ?`,
    now,
    now + 24 * 3_600_000,
  );
  for (const d of due) {
    // Mark first so a retry never sends twice.
    const changed = await run(`update appointments set reminder_sent_at = ? where id = ? and reminder_sent_at is null`, now, d.id);
    if (changed) await notifyAppointment(d.id, 'reminder');
  }
  return due.length;
}
