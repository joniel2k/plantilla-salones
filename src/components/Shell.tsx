import Link from 'next/link';
import type { SalonCtx } from '@/lib/server/context';
import { setLanguage, signOutAction } from '@/app/s/[salon]/actions';
import { BottomNav, type NavItem } from './BottomNav';

/**
 * Common skeleton: compact header (logo/name, language, sign in or out) → main block → role bottom nav.
 * Nothing commercial is hard-coded here: name, logo and color come from the salon.
 */
export function Shell({
  ctx,
  nav,
  roleLabel,
  switchTo,
  children,
}: {
  ctx: SalonCtx;
  nav: NavItem[];
  roleLabel?: string;
  switchTo?: { href: string; label: string };
  children: React.ReactNode;
}) {
  const { salon, base, t, user, locale } = ctx;
  const home = roleLabel ? nav[0].href : `${base}/`;
  return (
    <div className="app" lang={locale}>
      <header className="header">
        <Link href={home} className="brand">
          {salon.brand.logoUrl ? <img src={salon.brand.logoUrl} alt="" /> : null}
          <span>{salon.name}</span>
        </Link>
        {roleLabel ? <span className="role">{roleLabel}</span> : null}
        {switchTo ? (
          <Link className="btn small" href={switchTo.href}>
            {switchTo.label}
          </Link>
        ) : null}
        {salon.locales.length > 1 ? (
          <form action={setLanguage}>
            <input type="hidden" name="slug" value={salon.slug} />
            <input type="hidden" name="lang" value={locale === 'en' ? 'es' : 'en'} />
            <button className="btn small" type="submit" aria-label="Language">
              {locale === 'en' ? 'ES' : 'EN'}
            </button>
          </form>
        ) : null}
        {user ? (
          <form action={signOutAction}>
            <input type="hidden" name="slug" value={salon.slug} />
            <button className="btn small" type="submit">
              {t('nav.signOut')}
            </button>
          </form>
        ) : (
          <Link className="btn small" href={`${base}/entrar`}>
            {t('nav.signIn')}
          </Link>
        )}
      </header>
      <main>{children}</main>
      <BottomNav items={nav} />
    </div>
  );
}
