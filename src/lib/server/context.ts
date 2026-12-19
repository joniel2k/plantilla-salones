import 'server-only';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { translate, type Key } from '@/i18n/dict';
import { getRoles, getUser, myStaffId, type Role } from './auth';
import { getSalonBySlug, getSettings, type Locale } from './salon';

/**
 * Everything a salon page needs: the salon, its settings, the visitor's language and roles.
 * `base` is the URL prefix of the salon: "" on its own (sub)domain, "/s/<slug>" otherwise.
 */
export const salonContext = cache(async (slug: string) => {
  const salon = await getSalonBySlug(slug);
  if (!salon) notFound();
  const [settings, user, h, jar] = await Promise.all([getSettings(salon.id), getUser(), headers(), cookies()]);
  const roles: Role[] = user ? await getRoles(user.id, salon.id) : [];
  const wanted = (jar.get('lang')?.value ?? user?.locale ?? salon.default_locale) as Locale;
  const locale: Locale = salon.locales.includes(wanted) ? wanted : salon.default_locale;
  const base = h.get('x-salon-base') ?? `/s/${salon.slug}`;
  const t = (key: Key, vars?: Record<string, string | number>) => translate(locale, key, vars);
  return { salon, settings, user, roles, locale, base, t };
});

export type SalonCtx = Awaited<ReturnType<typeof salonContext>>;

/** Server-side guard for the staff and admin shells. Hiding buttons is never the protection. */
export async function requireRole(slug: string, role: 'manager' | 'stylist' | 'client') {
  const ctx = await salonContext(slug);
  if (!ctx.user) redirect(`${ctx.base}/entrar?next=${role === 'manager' ? 'admin' : role === 'stylist' ? 'staff' : 'mis-citas'}`);
  const ok =
    role === 'client' ? true : role === 'stylist' ? ctx.roles.includes('stylist') || ctx.roles.includes('manager') : ctx.roles.includes('manager');
  if (!ok) redirect(`${ctx.base}/`);
  const staffId = await myStaffId(ctx.user.id, ctx.salon.id);
  return { ...ctx, user: ctx.user, staffId };
}
