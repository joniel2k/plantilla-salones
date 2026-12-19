import Link from 'next/link';
import { salonContext } from '@/lib/server/context';
import { wizardData } from '@/lib/server/wizard';
import { getServices, t10n } from '@/lib/server/salon';

export default async function Services({ params, searchParams }: PageProps<'/s/[salon]/servicios'>) {
  const { salon: slug } = await params;
  const { tab } = await searchParams;
  const ctx = await salonContext(slug);
  const { base, t, locale, salon } = ctx;
  const { services, categories } = await wizardData(ctx);
  const promos = new Map((await getServices(salon.id)).map((s) => [s.id, t10n(s.promo, locale)]));
  const current = categories.find((c) => c.code === tab)?.code ?? categories[0]?.code;
  return (
    <>
      <h1>{t('nav.services')}</h1>
      <nav className="tabs">
        {categories.map((c) => (
          <Link key={c.code} href={`${base}/servicios?tab=${c.code}`} aria-current={c.code === current ? 'page' : undefined}>
            {c.label}
          </Link>
        ))}
      </nav>
      <ul className="list">
        {services
          .filter((s) => s.cat === current)
          .map((s) => (
            <li key={s.id}>
              <Link href={`${base}/servicios/${s.id}`} className="row between" style={{ textDecoration: 'none' }}>
                <span className="grow">
                  {s.name}
                  {promos.get(s.id) ? <span className="badge ok" style={{ marginLeft: 6 }}>{promos.get(s.id)}</span> : null}
                  <br />
                  <small>
                    {s.duration} {t('common.min')}
                  </small>
                </span>
                <b>{s.price ?? <small>{t('common.priceTbc')}</small>}</b>
              </Link>
            </li>
          ))}
      </ul>
    </>
  );
}
