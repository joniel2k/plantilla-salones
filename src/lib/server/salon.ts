import 'server-only';
import { cache } from 'react';
import { all, bool, first, parseJson, qs } from './db';

export type Locale = 'en' | 'es';
export type L10n = Partial<Record<Locale, string>>;

export type Salon = {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  timezone: string;
  currency: string;
  locales: Locale[];
  default_locale: Locale;
  brand: { logoUrl?: string; primary?: string; accent?: string };
  contact: { phone?: string; email?: string; address?: string };
};

export type Settings = {
  salon_id: string;
  granularity_min: number;
  hold_min: number;
  cancel_until_hours: number;
  book_ahead_days: number;
  release_rest: boolean;
  max_gap_min: number;
  buffer_min: number;
  allow_any_staff: boolean;
  notify_channels: string[];
  visual_consult: boolean;
  showcase: { blocks: string[]; texts: Record<string, L10n> };
};

export type Category = { id: string; code: 'hair' | 'barber' | 'nails'; names: L10n; position: number; visible: boolean };

export type Service = {
  id: string;
  category_id: string;
  names: L10n;
  descriptions: L10n;
  price_from_cents: number | null;
  price_to_cents: number | null;
  price_open: boolean;
  promo: L10n | null;
  visible: boolean;
  active: boolean;
  position: number;
};

export type SegmentRow = {
  id: string;
  service_id: string;
  position: number;
  label: L10n;
  duration_min: number;
  uses_staff: boolean;
  resource_kind: 'wash' | 'nails' | 'other' | null;
  is_rest: boolean;
};

export type StaffRow = {
  id: string;
  user_id: string | null;
  display_name: string;
  color: string;
  commission_pct: number;
  bio: L10n;
  visible: boolean;
  active: boolean;
};

const SVC_JSON = ['names', 'descriptions', 'promo'] as const;
const mapService = (r: Service) => {
  parseJson(r, ...SVC_JSON);
  r.price_open = bool(r.price_open);
  r.visible = bool(r.visible);
  r.active = bool(r.active);
  return r;
};
const mapStaff = <T extends StaffRow>(r: T) => {
  parseJson(r, 'bio');
  r.visible = bool(r.visible);
  r.active = bool(r.active);
  return r;
};

export const getSalonBySlug = cache(async (slug: string): Promise<Salon | null> => {
  const s = await first<Salon>(
    `select id, slug, name, domain, timezone, currency, locales, default_locale, brand, contact from salons where slug = ?`,
    slug,
  );
  return s ? parseJson(s, 'locales', 'brand', 'contact') : null;
});

export const getSettings = cache(async (salonId: string): Promise<Settings> => {
  const s = (await first<Settings>(`select * from salon_settings where salon_id = ?`, salonId))!;
  parseJson(s, 'notify_channels', 'showcase');
  for (const k of ['release_rest', 'allow_any_staff', 'visual_consult'] as const) s[k] = bool(s[k]);
  return s;
});

export const getCategories = cache(async (salonId: string) =>
  (
    await all<Category>(`select id, code, names, position, visible from service_categories where salon_id = ? order by position`, salonId)
  ).map((c) => ({ ...parseJson(c, 'names'), visible: bool(c.visible) })),
);

export const getServices = cache(async (salonId: string, opts: { all?: boolean } = {}) =>
  (
    await all<Service>(
      `select * from services where salon_id = ? and active = 1 ${opts.all ? '' : 'and visible = 1'} order by position, id`,
      salonId,
    )
  ).map(mapService),
);

export const getService = cache(async (salonId: string, id: string) => {
  const s = await first<Service>(`select * from services where salon_id = ? and id = ?`, salonId, id);
  return s ? mapService(s) : null;
});

export const getSegments = cache(async (serviceIds: string[]) =>
  serviceIds.length
    ? (
        await all<SegmentRow>(
          `select * from service_segments where service_id in (${qs(serviceIds.length)}) order by service_id, position`,
          ...serviceIds,
        )
      ).map((r) => ({ ...parseJson(r, 'label'), uses_staff: bool(r.uses_staff), is_rest: bool(r.is_rest) }))
    : [],
);

export const getStaff = cache(async (salonId: string, opts: { all?: boolean } = {}) =>
  (
    await all<StaffRow>(
      `select * from staff where salon_id = ? ${opts.all ? '' : 'and active = 1'} order by active desc, display_name`,
      salonId,
    )
  ).map(mapStaff),
);

/** Staff who perform a given service. */
export const getStaffForService = cache(async (salonId: string, serviceId: string) =>
  (
    await all<StaffRow & { duration_adjust_min: number }>(
      `select st.*, ss.duration_adjust_min from staff st join staff_services ss on ss.staff_id = st.id
       where st.salon_id = ? and st.active = 1 and ss.service_id = ? order by st.display_name`,
      salonId,
      serviceId,
    )
  ).map(mapStaff),
);

export const getOpeningHours = cache(async (salonId: string) =>
  all<{ weekday: number; opens: string; closes: string }>(
    `select weekday, opens, closes from opening_hours where salon_id = ? order by weekday, opens`,
    salonId,
  ),
);

export function serviceDuration(segs: SegmentRow[]) {
  return segs.reduce((a, s) => a + s.duration_min, 0);
}

export function t10n(v: L10n | null | undefined, locale: Locale, fallback = '') {
  if (!v) return fallback;
  return v[locale] ?? v.en ?? v.es ?? fallback;
}

export function formatPrice(
  s: Pick<Service, 'price_from_cents' | 'price_to_cents' | 'price_open'>,
  locale: Locale,
  currency = 'USD',
) {
  if (s.price_from_cents == null) return null;
  const f = (c: number) =>
    new Intl.NumberFormat(locale === 'es' ? 'es-US' : 'en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: c % 100 ? 2 : 0,
    }).format(c / 100);
  if (s.price_to_cents) return `${f(s.price_from_cents)}–${f(s.price_to_cents)}`;
  return s.price_open ? `${f(s.price_from_cents)}+` : f(s.price_from_cents);
}
