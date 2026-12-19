import Link from 'next/link';
import { notFound } from 'next/navigation';
import { salonContext } from '@/lib/server/context';
import { formatPrice, getSegments, getService, getStaffForService, serviceDuration, t10n } from '@/lib/server/salon';

export default async function ServiceDetail({ params }: PageProps<'/s/[salon]/servicios/[id]'>) {
  const { salon: slug, id } = await params;
  const { salon, base, t, locale } = await salonContext(slug);
  const s = await getService(salon.id, id);
  if (!s || !s.visible || !s.active) notFound();
  const [segs, staff] = await Promise.all([getSegments([s.id]), getStaffForService(salon.id, s.id)]);
  return (
    <>
      <div className="placeholder">[ image ]</div>
      <h1 style={{ marginTop: 12 }}>{t10n(s.names, locale)}</h1>
      {s.promo ? <span className="badge ok">{t10n(s.promo, locale)}</span> : null}
      {s.descriptions[locale] ? <p>{t10n(s.descriptions, locale)}</p> : null}
      <p>
        <b>{formatPrice(s, locale, salon.currency) ?? t('common.priceTbc')}</b> · {t('svc.duration')}: {serviceDuration(segs)} {t('common.min')}
      </p>
      <h2>{t('svc.steps')}</h2>
      <ol>
        {segs.map((g) => (
          <li key={g.id}>
            {t10n(g.label, locale)} · {g.duration_min} {t('common.min')}
            {g.resource_kind ? <small> · {t(`admin.kind.${g.resource_kind}`)}</small> : null}
          </li>
        ))}
      </ol>
      <h2>{t('svc.who')}</h2>
      <p>{staff.filter((x) => x.visible).map((x) => x.display_name).join(', ') || '—'}</p>
      <Link className="btn primary block" href={`${base}/reservar?service=${s.id}`}>
        {t('svc.book')}
      </Link>
    </>
  );
}
