import Link from 'next/link';
import { salonContext } from '@/lib/server/context';
import { getCategories, getOpeningHours, getStaff, t10n } from '@/lib/server/salon';

/** Configurable showcase: the manager chooses which blocks appear and their texts per language. */
export default async function Home({ params }: PageProps<'/s/[salon]'>) {
  const { salon: slug } = await params;
  const ctx = await salonContext(slug);
  const { salon, settings, base, t, locale } = ctx;
  const texts = settings.showcase.texts ?? {};
  const [cats, staff, hours] = await Promise.all([getCategories(salon.id), getStaff(salon.id), getOpeningHours(salon.id)]);
  const weekday = (n: number) =>
    new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, n)));

  const blocks: Record<string, React.ReactNode> = {
    hero: (
      <section key="hero">
        <div className="placeholder">{t10n(texts.heroImageAlt, locale, '[ hero image ]')}</div>
        <h1 style={{ marginTop: 12 }}>{t10n(texts.heroTitle, locale, salon.name)}</h1>
        {texts.heroText ? <p className="muted">{t10n(texts.heroText, locale)}</p> : null}
        <Link className="btn primary block" href={`${base}/reservar`} style={{ marginTop: 10 }}>
          {t('home.book')}
        </Link>
        {settings.visual_consult ? (
          <Link className="btn block" href={`${base}/consulta`} style={{ marginTop: 8 }}>
            {t('consult.title')}
          </Link>
        ) : null}
      </section>
    ),
    categories: (
      <section key="categories">
        <h2>{t('home.services')}</h2>
        <div className="tabs">
          {cats
            .filter((c) => c.visible)
            .map((c) => (
              <Link key={c.code} href={`${base}/servicios?tab=${c.code}`}>
                {t10n(c.names, locale, t(`cat.${c.code}`))}
              </Link>
            ))}
        </div>
      </section>
    ),
    staff: (
      <section key="staff">
        <h2>{t('home.team')}</h2>
        <div className="row">
          {staff
            .filter((s) => s.visible)
            .map((s) => (
              <div key={s.id} className="card" style={{ width: 120, textAlign: 'center' }}>
                <div className="placeholder" style={{ minHeight: 70 }} />
                <small>{s.display_name}</small>
              </div>
            ))}
        </div>
      </section>
    ),
    hours: (
      <section key="hours">
        <h2>{t('home.hours')}</h2>
        <table>
          <tbody>
            {[1, 2, 3, 4, 5, 6, 7].map((d) => {
              const h = hours.filter((x) => x.weekday === d);
              return (
                <tr key={d}>
                  <td>{weekday(d)}</td>
                  <td>{h.length ? h.map((x) => `${x.opens}–${x.closes}`).join(', ') : t('common.closed')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    ),
    contact: (
      <section key="contact">
        <h2>{t('home.contact')}</h2>
        {salon.contact.address ? <p>{salon.contact.address}</p> : null}
        {salon.contact.phone ? (
          <p>
            <a href={`tel:${salon.contact.phone}`}>{salon.contact.phone}</a>
          </p>
        ) : null}
        {salon.contact.email ? (
          <p>
            <a href={`mailto:${salon.contact.email}`}>{salon.contact.email}</a>
          </p>
        ) : null}
      </section>
    ),
  };
  return <>{(settings.showcase.blocks ?? Object.keys(blocks)).map((b) => blocks[b] ?? null)}</>;
}
