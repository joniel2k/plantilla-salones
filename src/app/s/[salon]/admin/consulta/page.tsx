import { requireRole } from '@/lib/server/context';
import { all } from '@/lib/server/db';
import { getServices, t10n, type L10n } from '@/lib/server/salon';
import { removeStyle, saveStyle, setVisualConsult } from '../../manage-actions';

/** Visual consult module: off by default; only the manager curates the style catalog. */
export default async function AdminConsult({ params, searchParams }: PageProps<'/s/[salon]/admin/consulta'>) {
  const { salon: slug } = await params;
  const { error } = await searchParams;
  const { salon, settings, t, base, locale } = await requireRole(slug, 'manager');
  const [items, services] = await Promise.all([
    all<{ id: string; category_code: string; image_url: string; names: string }>(`select * from style_catalog_items where salon_id = ? order by created_at desc`, salon.id),
    getServices(salon.id, { all: true }),
  ]);
  return (
    <>
      <h1>{t('admin.visual')}</h1>
      <form action={setVisualConsult} className="card row between">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="on" value={settings.visual_consult ? '0' : '1'} />
        <span>{t('admin.visualOn')}: <b>{settings.visual_consult ? t('common.yes') : t('common.no')}</b></span>
        <button className="btn small">{settings.visual_consult ? t('common.no') : t('common.yes')}</button>
      </form>
      <h2>{t('admin.styleCatalog')}</h2>
      <div className="row">
        {items.map((i) => (
          <div key={i.id} className="card" style={{ width: 150 }}>
            <img src={i.image_url} alt="" style={{ width: '100%', aspectRatio: '3/4', objectFit: 'cover' }} />
            <small>{t10n(JSON.parse(i.names) as L10n, locale)}</small>
            <form action={removeStyle}>
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="id" value={i.id} />
              <button className="btn small">{t('common.delete')}</button>
            </form>
          </div>
        ))}
      </div>
      {error ? <div className="alert bad">{error === 'permission' ? t('admin.personPermission') : t('admin.imageUrl')}</div> : null}
      <form action={saveStyle} className="card stack">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="back" value={`${base}/admin/consulta`} />
        <select name="cat" defaultValue="hair">
          {(['hair', 'barber', 'nails'] as const).map((c) => <option key={c} value={c}>{t(`cat.${c}`)}</option>)}
        </select>
        <input type="file" name="image" accept="image/*" />
        <input name="image_url" placeholder={t('admin.imageUrl')} />
        <div className="grid2">
          <input name="name_en" required placeholder={t('admin.nameEn')} />
          <input name="name_es" placeholder={t('admin.nameEs')} />
          <input name="suited_en" placeholder={`${t('admin.suitedFor')} (EN)`} />
          <input name="suited_es" placeholder={`${t('admin.suitedFor')} (ES)`} />
          <input name="note_en" placeholder={`${t('admin.stylistNote')} (EN)`} />
          <input name="note_es" placeholder={`${t('admin.stylistNote')} (ES)`} />
        </div>
        <input type="number" name="maintenance" min={1} max={52} placeholder={t('admin.maintenance')} />
        <label>{t('admin.linkedServices')}</label>
        <select name="services" multiple size={5}>
          {services.map((s) => <option key={s.id} value={s.id}>{t10n(s.names, locale)}</option>)}
        </select>
        <label className="check"><input type="checkbox" name="person_permission" /> {t('admin.personPermission')}</label>
        <button className="btn primary">{t('common.add')}</button>
      </form>
    </>
  );
}
