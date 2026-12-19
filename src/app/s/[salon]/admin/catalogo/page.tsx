import Link from 'next/link';
import { requireRole } from '@/lib/server/context';
import { formatPrice, getCategories, getSegments, getServices, serviceDuration, t10n } from '@/lib/server/salon';
import { saveCategory } from '../../manage-actions';

export default async function Catalog({ params }: PageProps<'/s/[salon]/admin/catalogo'>) {
  const { salon: slug } = await params;
  const { salon, t, base, locale } = await requireRole(slug, 'manager');
  const [cats, services] = await Promise.all([getCategories(salon.id), getServices(salon.id, { all: true })]);
  const segs = await getSegments(services.map((s) => s.id));
  return (
    <>
      <div className="row between">
        <h1 style={{ margin: 0 }}>{t('admin.services')}</h1>
        <Link className="btn small primary" href={`${base}/admin/catalogo/nuevo`}>{t('admin.newService')}</Link>
      </div>
      {cats.map((c) => (
        <section key={c.id}>
          <details>
            <summary><h2 style={{ display: 'inline' }}>{t10n(c.names, locale, t(`cat.${c.code}`))}</h2> {c.visible ? null : <span className="badge">—</span>}</summary>
            <form action={saveCategory} className="card row">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="code" value={c.code} />
              <input name="name_en" placeholder={`${t('admin.nameEn')} (${t(`cat.${c.code}`)})`} defaultValue={c.names.en ?? ''} />
              <input name="name_es" placeholder={t('admin.nameEs')} defaultValue={c.names.es ?? ''} />
              <label className="check"><input type="checkbox" name="visible" defaultChecked={c.visible} /> {t('common.visible')}</label>
              <button className="btn small">{t('common.save')}</button>
            </form>
          </details>
          <ul className="list">
            {services.filter((s) => s.category_id === c.id).map((s) => (
              <li key={s.id}>
                <Link href={`${base}/admin/catalogo/${s.id}`} className="row between" style={{ textDecoration: 'none' }}>
                  <span>
                    {t10n(s.names, locale)} {s.visible ? null : <span className="badge">hidden</span>}
                    <br />
                    <small>{serviceDuration(segs.filter((g) => g.service_id === s.id))} {t('common.min')} · {segs.filter((g) => g.service_id === s.id).length} {t('admin.segments').toLowerCase()}</small>
                  </span>
                  <b>{formatPrice(s, locale, salon.currency) ?? '—'}</b>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
