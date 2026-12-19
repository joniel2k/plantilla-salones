'use server';

/**
 * Server actions for the stylist and manager shells. Every action checks the role again on
 * the server: the shells hiding buttons is never the protection.
 */
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { getRoles, getUser, myStaffId } from '@/lib/server/auth';
import { all, batch, binding, first, run, uuid } from '@/lib/server/db';
import { getSalonBySlug } from '@/lib/server/salon';
import { adjustDuration, auditStmt, cancelAppointment, createBlock, deleteBlock, pendingThatFit, setStatus } from '@/lib/server/booking';
import { notifyAppointment, notifyPendingFits } from '@/lib/server/notify';
import { localToMs } from '@/lib/engine/time';

type Who = { salon: NonNullable<Awaited<ReturnType<typeof getSalonBySlug>>>; userId: string; role: 'manager' | 'stylist'; staffId: string | null };

async function who(form: FormData, need: 'stylist' | 'manager'): Promise<Who> {
  const salon = await getSalonBySlug(String(form.get('slug')));
  const user = await getUser();
  if (!salon || !user) throw new Error('forbidden');
  const roles = await getRoles(user.id, salon.id);
  const role = roles.includes('manager') ? 'manager' : roles.includes('stylist') ? 'stylist' : null;
  if (!role || (need === 'manager' && role !== 'manager')) throw new Error('forbidden');
  return { salon, userId: user.id, role, staffId: await myStaffId(user.id, salon.id) };
}

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const n = (f: FormData, k: string, d = 0) => {
  const v = Number(f.get(k));
  return Number.isFinite(v) && f.get(k) !== '' && f.get(k) !== null ? v : d;
};
const on = (f: FormData, k: string) => f.get(k) === 'on' || f.get(k) === '1';
const cents = (f: FormData, k: string) => (s(f, k) === '' ? null : Math.round(Number(s(f, k).replace(',', '.')) * 100));
const done = (slug: string) => revalidatePath(`/s/${slug}`, 'layout');

async function baseUrl() {
  const h = await headers();
  return `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('x-forwarded-host') ?? h.get('host')}`;
}

/** A stylist may act on their own appointments only; the manager on all. */
async function ownsAppointment(w: Who, id: string) {
  if (w.role === 'manager') return true;
  return !!(await first(`select 1 from appointments where id = ? and salon_id = ? and staff_id = ?`, id, w.salon.id, w.staffId));
}

// ───────────── Appointment actions (stylist and manager) ─────────────

export async function apptStatus(form: FormData) {
  const w = await who(form, 'stylist');
  const id = s(form, 'id');
  if (!(await ownsAppointment(w, id))) return;
  await setStatus({ salonId: w.salon.id, appointmentId: id, action: s(form, 'action'), actor: { userId: w.userId, role: w.role } });
  done(w.salon.slug);
}

export async function apptAdjust(form: FormData) {
  const w = await who(form, 'stylist');
  const id = s(form, 'id');
  if (!(await ownsAppointment(w, id))) return;
  const r = await adjustDuration({ salonId: w.salon.id, appointmentId: id, deltaMin: n(form, 'delta'), actor: { userId: w.userId, role: w.role } });
  done(w.salon.slug);
  if (!r.ok) redirect(`${s(form, 'back')}?error=clash`);
}

export async function apptNote(form: FormData) {
  const w = await who(form, 'stylist');
  const id = s(form, 'id');
  if (!(await ownsAppointment(w, id))) return;
  await run(`update appointments set internal_note = ? where id = ? and salon_id = ?`, s(form, 'note').slice(0, 1000), id, w.salon.id);
  done(w.salon.slug);
}

/** Stylist must give a reason; manager writes a note the client sees. */
export async function apptCancel(form: FormData) {
  const w = await who(form, 'stylist');
  const id = s(form, 'id');
  const reason = s(form, 'reason').slice(0, 300);
  if (!reason || !(await ownsAppointment(w, id))) return;
  if (await cancelAppointment({ salonId: w.salon.id, appointmentId: id, actor: { userId: w.userId, role: w.role }, reason })) {
    if (w.role === 'manager') await run(`update appointments set manager_note = ? where id = ?`, reason, id);
    const b = await baseUrl();
    after(async () => {
      await notifyAppointment(id, 'cancelled', { by: w.role, baseUrl: b });
      const fits = await pendingThatFit(w.salon.id);
      if (fits.length) await notifyPendingFits(w.salon.id, fits, b);
    });
  }
  done(w.salon.slug);
}

// ───────────── Breaks and blocks ─────────────

export async function addBlock(form: FormData) {
  const w = await who(form, 'stylist');
  const day = s(form, 'day');
  const start = localToMs(day, s(form, 'from'), w.salon.timezone);
  const end = localToMs(day, s(form, 'to'), w.salon.timezone);
  const kind = (['break', 'block', 'closure'].includes(s(form, 'kind')) ? s(form, 'kind') : 'block') as 'break' | 'block' | 'closure';
  const staffId = w.role === 'manager' && s(form, 'staffId') ? s(form, 'staffId') : w.staffId;
  const resourceId = w.role === 'manager' && s(form, 'resourceId') ? s(form, 'resourceId') : null;
  const r = await createBlock({
    salonId: w.salon.id, staffId: resourceId ? null : staffId, resourceId, start, end, kind, reason: s(form, 'reason') || null,
    actor: { userId: w.userId, role: w.role },
  });
  done(w.salon.slug);
  if (!r.ok) redirect(`${s(form, 'back')}?error=clash`);
}

export async function removeBlock(form: FormData) {
  const w = await who(form, 'stylist');
  await deleteBlock({ salonId: w.salon.id, blockId: s(form, 'id'), staffId: w.role === 'manager' ? null : w.staffId, actor: { userId: w.userId, role: w.role } });
  done(w.salon.slug);
}

// ───────────── Stylist profile ─────────────

function hoursFrom(form: FormData) {
  const rows: [number, string, string][] = [];
  for (let d = 1; d <= 7; d++) {
    const a = s(form, `h${d}_from`);
    const b = s(form, `h${d}_to`);
    if (a && b && b > a) rows.push([d, a, b]);
  }
  return rows;
}

/** Stylists set their own shift and per-service extra minutes; the manager does it for anyone. */
export async function saveStaffHours(form: FormData) {
  const w = await who(form, 'stylist');
  const staffId = w.role === 'manager' && s(form, 'staffId') ? s(form, 'staffId') : w.staffId;
  if (!staffId || !(await first(`select 1 from staff where id = ? and salon_id = ?`, staffId, w.salon.id))) return;
  const hours = hoursFrom(form);
  const adj = await all<{ service_id: string }>(`select service_id from staff_services where staff_id = ?`, staffId);
  await batch([
    [`delete from staff_hours where staff_id = ?`, staffId],
    ...hours.map(([d, a, b]) => [`insert into staff_hours (staff_id, weekday, starts, ends) values (?,?,?,?)`, staffId, d, a, b] as [string, ...unknown[]]),
    ...adj
      .filter((x) => form.has(`adj_${x.service_id}`))
      .map((x) => [
        `update staff_services set duration_adjust_min = ? where staff_id = ? and service_id = ?`,
        Math.max(-60, Math.min(120, n(form, `adj_${x.service_id}`))), staffId, x.service_id,
      ] as [string, ...unknown[]]),
    auditStmt(w.salon.id, w.userId, 'staff', staffId, 'hours', null, { hours }),
  ]);
  done(w.salon.slug);
}

// ───────────── Manager: catalog ─────────────

export async function saveService(form: FormData) {
  const w = await who(form, 'manager');
  const id = s(form, 'id') || uuid();
  const isNew = !s(form, 'id');
  const cat = await first<{ id: string }>(`select id from service_categories where salon_id = ? and code = ?`, w.salon.id, s(form, 'cat'));
  if (!cat) return;
  const names = JSON.stringify({ en: s(form, 'name_en'), es: s(form, 'name_es') || s(form, 'name_en') });
  const desc = JSON.stringify({ en: s(form, 'desc_en'), es: s(form, 'desc_es') });
  const promo = s(form, 'promo_en') || s(form, 'promo_es') ? JSON.stringify({ en: s(form, 'promo_en'), es: s(form, 'promo_es') }) : null;
  // Segments come as parallel lists; empty rows are skipped.
  const lab = form.getAll('seg_en').map(String);
  const segs = lab
    .map((en, i) => ({
      en: en.trim(),
      es: String(form.getAll('seg_es')[i] ?? '').trim(),
      min: Number(form.getAll('seg_min')[i]),
      kind: String(form.getAll('seg_kind')[i] ?? ''),
      rest: form.getAll('seg_rest').map(String).includes(String(i)),
      staff: !form.getAll('seg_nostaff').map(String).includes(String(i)),
    }))
    .filter((x) => x.en && x.min >= 5);
  if (!segs.length || !s(form, 'name_en')) redirect(`${s(form, 'back')}?error=segments`);
  const before = isNew ? null : await first(`select * from services where id = ? and salon_id = ?`, id, w.salon.id);
  if (!isNew && !before) return;
  await batch([
    isNew
      ? [
          `insert into services (id, salon_id, category_id, names, descriptions, price_from_cents, price_to_cents, price_open, promo, visible, position)
           values (?,?,?,?,?,?,?,?,?,?, (select coalesce(max(position),0)+1 from services where salon_id = ?))`,
          id, w.salon.id, cat.id, names, desc, cents(form, 'price_from'), cents(form, 'price_to'), on(form, 'price_open'), promo, on(form, 'visible'), w.salon.id,
        ]
      : [
          `update services set category_id = ?, names = ?, descriptions = ?, price_from_cents = ?, price_to_cents = ?, price_open = ?, promo = ?, visible = ?
           where id = ? and salon_id = ?`,
          cat.id, names, desc, cents(form, 'price_from'), cents(form, 'price_to'), on(form, 'price_open'), promo, on(form, 'visible'), id, w.salon.id,
        ],
    [`delete from service_segments where service_id = ?`, id],
    ...segs.map((g, i) => [
      `insert into service_segments (id, service_id, position, label, duration_min, uses_staff, resource_kind, is_rest) values (?,?,?,?,?,?,?,?)`,
      uuid(), id, i + 1, JSON.stringify({ en: g.en, es: g.es || g.en }), g.min, g.staff, ['wash', 'nails', 'other'].includes(g.kind) ? g.kind : null, g.rest,
    ] as [string, ...unknown[]]),
    auditStmt(w.salon.id, w.userId, 'service', id, isNew ? 'create' : 'update', before, { names, segs, price_from: cents(form, 'price_from') }),
  ]);
  done(w.salon.slug);
  redirect(`${s(form, 'base')}/admin/catalogo`);
}

export async function archiveService(form: FormData) {
  const w = await who(form, 'manager');
  await run(`update services set active = 0 where id = ? and salon_id = ?`, s(form, 'id'), w.salon.id);
  await batch([auditStmt(w.salon.id, w.userId, 'service', s(form, 'id'), 'archive', null, null)]);
  done(w.salon.slug);
  redirect(`${s(form, 'base')}/admin/catalogo`);
}

export async function saveCategory(form: FormData) {
  const w = await who(form, 'manager');
  await run(
    `update service_categories set names = ?, visible = ? where salon_id = ? and code = ?`,
    JSON.stringify({ en: s(form, 'name_en') || undefined, es: s(form, 'name_es') || undefined }), on(form, 'visible'), w.salon.id, s(form, 'code'),
  );
  done(w.salon.slug);
}

// ───────────── Manager: staff ─────────────

export async function saveStaff(form: FormData) {
  const w = await who(form, 'manager');
  const id = s(form, 'id') || uuid();
  const isNew = !s(form, 'id');
  const email = s(form, 'email').toLowerCase();
  let userId: string | null = null;
  if (email) {
    await run(`insert into users (id, email, name) values (?,?,?) on conflict (email) do nothing`, uuid(), email, s(form, 'name'));
    userId = (await first<{ id: string }>(`select id from users where email = ?`, email))!.id;
  }
  const services = await all<{ id: string }>(`select id from services where salon_id = ? and active = 1`, w.salon.id);
  const hours = hoursFrom(form);
  const entries: [string, ...unknown[]][] = [
    isNew
      ? [`insert into staff (id, salon_id, user_id, display_name, color, commission_pct, bio, visible, active) values (?,?,?,?,?,?,?,?,1)`,
          id, w.salon.id, userId, s(form, 'name'), s(form, 'color') || '#888888', n(form, 'commission'),
          JSON.stringify({ en: s(form, 'bio_en'), es: s(form, 'bio_es') }), on(form, 'visible')]
      : [`update staff set user_id = coalesce(?, user_id), display_name = ?, color = ?, commission_pct = ?, bio = ?, visible = ?, active = ?
          where id = ? and salon_id = ?`,
          userId, s(form, 'name'), s(form, 'color') || '#888888', n(form, 'commission'),
          JSON.stringify({ en: s(form, 'bio_en'), es: s(form, 'bio_es') }), on(form, 'visible'), on(form, 'active'), id, w.salon.id],
    [`delete from staff_hours where staff_id = ?`, id],
    ...hours.map(([d, a, b]) => [`insert into staff_hours (staff_id, weekday, starts, ends) values (?,?,?,?)`, id, d, a, b] as [string, ...unknown[]]),
    [`delete from staff_services where staff_id = ?`, id],
    ...services
      .filter((x) => on(form, `svc_${x.id}`))
      .map((x) => [`insert into staff_services (staff_id, service_id, duration_adjust_min) values (?,?,?)`, id, x.id, n(form, `adj_${x.id}`)] as [string, ...unknown[]]),
    auditStmt(w.salon.id, w.userId, 'staff', id, isNew ? 'create' : 'update', null, { name: s(form, 'name'), commission: n(form, 'commission') }),
  ];
  if (userId) {
    entries.push([`insert or ignore into memberships (user_id, salon_id, role) values (?,?, 'stylist')`, userId, w.salon.id]);
    entries.push([`update memberships set active = ? where user_id = ? and salon_id = ? and role = 'stylist'`, isNew || on(form, 'active'), userId, w.salon.id]);
  }
  await batch(entries);
  done(w.salon.slug);
  redirect(`${s(form, 'base')}/admin/personal`);
}

/** Adds or removes manager access for an email. A manager cannot remove their own access. */
export async function setManager(form: FormData) {
  const w = await who(form, 'manager');
  const email = s(form, 'email').toLowerCase();
  if (!email) return;
  await run(`insert into users (id, email) values (?,?) on conflict (email) do nothing`, uuid(), email);
  const u = (await first<{ id: string }>(`select id from users where email = ?`, email))!;
  if (s(form, 'op') === 'remove') {
    if (u.id === w.userId) return;
    await run(`update memberships set active = 0 where user_id = ? and salon_id = ? and role = 'manager'`, u.id, w.salon.id);
  } else {
    await run(`insert into memberships (user_id, salon_id, role) values (?,?, 'manager') on conflict do update set active = 1`, u.id, w.salon.id);
  }
  await batch([auditStmt(w.salon.id, w.userId, 'membership', u.id, `manager_${s(form, 'op') || 'add'}`, null, { email })]);
  done(w.salon.slug);
}

// ───────────── Manager: spaces, rules, showcase ─────────────

export async function saveResource(form: FormData) {
  const w = await who(form, 'manager');
  const kind = ['wash', 'nails', 'other'].includes(s(form, 'kind')) ? s(form, 'kind') : 'other';
  if (s(form, 'id')) {
    await run(`update resources set name = ?, kind = ?, active = ? where id = ? and salon_id = ?`, s(form, 'name'), kind, on(form, 'active'), s(form, 'id'), w.salon.id);
  } else if (s(form, 'name')) {
    await run(`insert into resources (id, salon_id, kind, name) values (?,?,?,?)`, uuid(), w.salon.id, kind, s(form, 'name'));
  }
  done(w.salon.slug);
}

export async function saveRules(form: FormData) {
  const w = await who(form, 'manager');
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  const gran = [5, 10, 15, 20, 30].includes(n(form, 'granularity_min')) ? n(form, 'granularity_min') : 15;
  const opening: [number, string, string][] = [];
  for (let d = 1; d <= 7; d++) {
    const a = s(form, `o${d}_from`);
    const b = s(form, `o${d}_to`);
    if (a && b && b > a) opening.push([d, a, b]);
  }
  await batch([
    [
      `update salon_settings set granularity_min = ?, hold_min = ?, cancel_until_hours = ?, book_ahead_days = ?, release_rest = ?,
         max_gap_min = ?, buffer_min = ?, allow_any_staff = ? where salon_id = ?`,
      gran, clamp(n(form, 'hold_min', 5), 1, 30), clamp(n(form, 'cancel_until_hours', 24), 0, 720), clamp(n(form, 'book_ahead_days', 30), 1, 365),
      on(form, 'release_rest'), clamp(n(form, 'max_gap_min'), 0, 60), clamp(n(form, 'buffer_min'), 0, 60), on(form, 'allow_any_staff'), w.salon.id,
    ],
    [`delete from opening_hours where salon_id = ?`, w.salon.id],
    ...opening.map(([d, a, b]) => [`insert into opening_hours (salon_id, weekday, opens, closes) values (?,?,?,?)`, w.salon.id, d, a, b] as [string, ...unknown[]]),
    auditStmt(w.salon.id, w.userId, 'settings', w.salon.id, 'rules', null, Object.fromEntries(form.entries())),
  ]);
  done(w.salon.slug);
}

export async function addException(form: FormData) {
  const w = await who(form, 'manager');
  const closed = !s(form, 'opens');
  await run(
    `insert into opening_exceptions (salon_id, day, closed, opens, closes, note) values (?,?,?,?,?,?)
     on conflict (salon_id, day) do update set closed = excluded.closed, opens = excluded.opens, closes = excluded.closes, note = excluded.note`,
    w.salon.id, s(form, 'day'), closed, s(form, 'opens') || null, s(form, 'closes') || null, s(form, 'note') || null,
  );
  done(w.salon.slug);
}

export async function removeException(form: FormData) {
  const w = await who(form, 'manager');
  await run(`delete from opening_exceptions where id = ? and salon_id = ?`, n(form, 'id'), w.salon.id);
  done(w.salon.slug);
}

export async function saveShowcase(form: FormData) {
  const w = await who(form, 'manager');
  const blocks = ['hero', 'categories', 'staff', 'hours', 'contact'].filter((b) => on(form, `block_${b}`));
  const texts = {
    heroTitle: { en: s(form, 'heroTitle_en'), es: s(form, 'heroTitle_es') },
    heroText: { en: s(form, 'heroText_en'), es: s(form, 'heroText_es') },
  };
  const locales = ['en', 'es'].filter((l) => on(form, `loc_${l}`));
  const def = s(form, 'default_locale') === 'es' ? 'es' : 'en';
  await batch([
    [`update salon_settings set showcase = ? where salon_id = ?`, JSON.stringify({ blocks, texts }), w.salon.id],
    [
      `update salons set name = ?, brand = ?, contact = ?, default_locale = ?, locales = ?, timezone = ? where id = ?`,
      s(form, 'name') || w.salon.name,
      JSON.stringify({ logoUrl: s(form, 'logoUrl') || undefined, primary: s(form, 'primary') || undefined }),
      JSON.stringify({ phone: s(form, 'phone') || undefined, email: s(form, 'email') || undefined, address: s(form, 'address') || undefined }),
      def, JSON.stringify(locales.length ? (locales.includes(def) ? locales : [...locales, def]) : [def]),
      s(form, 'timezone') || w.salon.timezone, w.salon.id,
    ],
    auditStmt(w.salon.id, w.userId, 'settings', w.salon.id, 'showcase', null, { blocks, texts }),
  ]);
  done(w.salon.slug);
}

// ───────────── Manager: visual consult ─────────────

export async function setVisualConsult(form: FormData) {
  const w = await who(form, 'manager');
  await run(`update salon_settings set visual_consult = ? where salon_id = ?`, on(form, 'on'), w.salon.id);
  await batch([auditStmt(w.salon.id, w.userId, 'settings', w.salon.id, 'visual_consult', null, { on: on(form, 'on') })]);
  done(w.salon.slug);
}

type R2 = { put(key: string, value: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown> };

/** Only the manager adds styles. Images go to R2 (or an external URL); client photos never do. */
export async function saveStyle(form: FormData) {
  const w = await who(form, 'manager');
  if (!on(form, 'person_permission')) redirect(`${s(form, 'back')}?error=permission`);
  let imageUrl = s(form, 'image_url');
  const file = form.get('image') as File | null;
  if (file && file.size > 0) {
    if (file.size > 5_000_000 || !file.type.startsWith('image/')) redirect(`${s(form, 'back')}?error=image`);
    const bucket = await binding<R2>('MEDIA');
    if (bucket) {
      const key = `${w.salon.id}/styles/${uuid()}`;
      await bucket.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
      imageUrl = `/media/${key}`;
    }
  }
  if (!imageUrl) redirect(`${s(form, 'back')}?error=image`);
  const cat = ['hair', 'barber', 'nails'].includes(s(form, 'cat')) ? s(form, 'cat') : 'hair';
  const id = uuid();
  await batch([
    [
      `insert into style_catalog_items (id, salon_id, category_code, image_url, names, service_ids, tech, person_permission, visible) values (?,?,?,?,?,?,?,1,1)`,
      id, w.salon.id, cat, imageUrl,
      JSON.stringify({ en: s(form, 'name_en'), es: s(form, 'name_es') || s(form, 'name_en') }),
      JSON.stringify(form.getAll('services').map(String)),
      JSON.stringify({
        suitedFor: { en: s(form, 'suited_en'), es: s(form, 'suited_es') },
        maintenanceWeeks: n(form, 'maintenance') || null,
        note: { en: s(form, 'note_en'), es: s(form, 'note_es') },
      }),
    ],
    auditStmt(w.salon.id, w.userId, 'style', id, 'create', null, { imageUrl }),
  ]);
  done(w.salon.slug);
}

export async function removeStyle(form: FormData) {
  const w = await who(form, 'manager');
  await run(`delete from style_catalog_items where id = ? and salon_id = ?`, s(form, 'id'), w.salon.id);
  done(w.salon.slug);
}
