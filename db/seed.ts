/**
 * Demo data: one fictional salon with placeholder services, staff and shared areas.
 * Durations are the spec's reference values and prices are examples: adjust per salon.
 *
 *   npx tsx db/seed.ts demo > db/seed-demo.sql
 *   npx wrangler d1 execute salones --local --file db/seed-demo.sql   (or --remote)
 */

type Seg = [en: string, es: string, min: number, kind: 'wash' | 'nails' | null, rest?: boolean];
type Svc = { cat: 'hair' | 'barber' | 'nails'; en: string; es: string; from: number | null; open?: boolean; segs: Seg[] };
export type Entry = [string, ...unknown[]];

const CUT: Seg = ['Cut', 'Corte', 30, null];
const WASH: Seg = ['Wash', 'Lavado', 10, 'wash'];

export const DEMO_SERVICES: Svc[] = [
  { cat: 'hair', en: 'Haircut', es: 'Corte', from: 1700, segs: [CUT] },
  { cat: 'hair', en: 'Haircut with wash', es: 'Corte con lavado', from: 2100, segs: [WASH, CUT] },
  { cat: 'hair', en: 'Wash and style', es: 'Lavado y peinado', from: 2800, segs: [WASH, ['Blow-dry and style', 'Secado y peinado', 30, null]] },
  { cat: 'hair', en: 'Senior haircut', es: 'Corte senior', from: 1500, segs: [CUT] },
  {
    cat: 'hair', en: 'Color', es: 'Color', from: 5500, open: true,
    segs: [['Application', 'Aplicación', 30, null], ['Processing', 'Reposo', 30, null, true], ['Rinse', 'Enjuague', 10, 'wash'], ['Dry', 'Secado', 20, null]],
  },
  {
    cat: 'hair', en: 'Perm', es: 'Permanente', from: 6000, open: true,
    segs: [['Application', 'Aplicación', 45, null], ['Processing', 'Reposo', 20, null, true], ['Rinse and neutralize', 'Enjuague y neutralizado', 15, 'wash'], ['Dry', 'Secado', 20, null]],
  },
  { cat: 'hair', en: 'Facial wax', es: 'Cera facial', from: 1000, segs: [['Wax', 'Cera', 15, null]] },
  { cat: 'barber', en: 'Haircut', es: 'Corte', from: 1700, segs: [CUT] },
  { cat: 'barber', en: 'Beard', es: 'Barba', from: 500, segs: [['Beard', 'Barba', 15, null]] },
  { cat: 'nails', en: 'Gel manicure', es: 'Manicure en gel', from: null, segs: [['Manicure', 'Manicure', 45, 'nails']] },
];

const id = () => crypto.randomUUID();
const j = (v: unknown) => JSON.stringify(v);

export function seedEntries(slug = 'demo') {
  const e: Entry[] = [];
  const salonId = id();
  e.push([`delete from salons where slug = ?`, slug]);
  e.push([
    `insert into salons (id, slug, name, timezone, locales, default_locale, brand, contact) values (?,?,?,?,?,?,?,?)`,
    salonId, slug, 'Demo Salon', 'America/New_York', j(['en', 'es']), 'en',
    j({ primary: '#222222' }), j({ phone: '+1 555 0100', email: 'hello@example.com', address: '123 Main St' }),
  ]);
  e.push([`insert into salon_settings (salon_id) values (?)`, salonId]);
  for (let wd = 1; wd <= 6; wd++) {
    e.push([`insert into opening_hours (salon_id, weekday, opens, closes) values (?,?,?,?)`, salonId, wd, '09:00', wd === 6 ? '14:00' : '18:00']);
  }

  const cats: Record<string, string> = {};
  (['hair', 'barber', 'nails'] as const).forEach((code, i) => {
    cats[code] = id();
    e.push([`insert into service_categories (id, salon_id, code, position) values (?,?,?,?)`, cats[code], salonId, code, i]);
  });

  const svcIds: Record<string, string[]> = { hair: [], barber: [], nails: [] };
  DEMO_SERVICES.forEach((s, i) => {
    const sid = id();
    svcIds[s.cat].push(sid);
    e.push([
      `insert into services (id, salon_id, category_id, names, price_from_cents, price_open, position) values (?,?,?,?,?,?,?)`,
      sid, salonId, cats[s.cat], j({ en: s.en, es: s.es }), s.from, s.open ? 1 : 0, i,
    ]);
    s.segs.forEach(([en, es, min, kind, rest], k) => {
      e.push([
        `insert into service_segments (id, service_id, position, label, duration_min, uses_staff, resource_kind, is_rest) values (?,?,?,?,?,?,?,?)`,
        id(), sid, k + 1, j({ en, es }), min, 1, kind, rest ? 1 : 0,
      ]);
    });
  });

  e.push([`insert into resources (id, salon_id, kind, name) values (?,?,?,?)`, id(), salonId, 'wash', 'Wash 1']);
  e.push([`insert into resources (id, salon_id, kind, name) values (?,?,?,?)`, id(), salonId, 'nails', 'Nails 1']);

  const people = [
    { email: `manager@${slug}.test`, name: 'Morgan', role: 'manager' },
    { email: `stylist1@${slug}.test`, name: 'Alex', role: 'stylist', color: '#3b82f6', cats: ['hair'] },
    { email: `stylist2@${slug}.test`, name: 'Sam', role: 'stylist', color: '#10b981', cats: ['hair', 'barber'] },
    { email: `stylist3@${slug}.test`, name: 'Jordan', role: 'stylist', color: '#f59e0b', cats: ['nails'] },
    { email: `client@${slug}.test`, name: 'Casey', role: 'client' },
  ];
  const staffIds: string[] = [];
  for (const p of people) {
    const uid = id();
    e.push([`delete from users where email = ?`, p.email]);
    e.push([`insert into users (id, email, name) values (?,?,?)`, uid, p.email, p.name]);
    e.push([`insert into memberships (user_id, salon_id, role) values (?,?,?)`, uid, salonId, p.role]);
    if (p.role === 'stylist') {
      const st = id();
      staffIds.push(st);
      e.push([
        `insert into staff (id, salon_id, user_id, display_name, color, commission_pct) values (?,?,?,?,?,?)`,
        st, salonId, uid, p.name, p.color!, 40,
      ]);
      for (let wd = 1; wd <= 6; wd++) {
        e.push([`insert into staff_hours (staff_id, weekday, starts, ends) values (?,?,?,?)`, st, wd, '09:00', wd === 6 ? '14:00' : '18:00']);
      }
      for (const c of p.cats!) for (const sid of svcIds[c]) e.push([`insert into staff_services (staff_id, service_id) values (?,?)`, st, sid]);
    }
  }
  return { entries: e, salonId, staffIds, svcIds };
}

/** Inlines parameters so the seed can run as a plain .sql file with wrangler. */
export function toSqlFile(entries: Entry[]) {
  const lit = (v: unknown) =>
    v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
  return entries
    .map(([q, ...v]) => {
      let i = 0;
      return q.replace(/\?/g, () => lit(v[i++])).replace(/\s+/g, ' ') + ';';
    })
    .join('\n');
}

if (process.argv[1]?.endsWith('seed.ts')) {
  console.log(toSqlFile(seedEntries(process.argv[2] ?? 'demo').entries));
}
