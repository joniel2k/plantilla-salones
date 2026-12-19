import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/server/context';
import { getCategories, getSegments, getService, type SegmentRow, type Service } from '@/lib/server/salon';
import { archiveService, saveService } from '../../../manage-actions';

/** Service editor: names per language, price or range, and the segments the engine books. */
export default async function EditService({ params, searchParams }: PageProps<'/s/[salon]/admin/catalogo/[id]'>) {
  const { salon: slug, id } = await params;
  const { error } = await searchParams;
  const { salon, t, base, locale } = await requireRole(slug, 'manager');
  const isNew = id === 'nuevo';
  const svc: Service | null = isNew ? null : await getService(salon.id, id);
  if (!isNew && !svc) notFound();
  const cats = await getCategories(salon.id);
  const segs: Partial<SegmentRow>[] = svc ? await getSegments([svc.id]) : [{ label: {}, duration_min: 30, uses_staff: true, resource_kind: null, is_rest: false }];
  const rows = [...segs, {}, {}];
  const price = (c: number | null | undefined) => (c == null ? '' : (c / 100).toString());
  return (
    <form action={saveService} className="stack">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="base" value={base} />
      <input type="hidden" name="back" value={`${base}/admin/catalogo/${id}`} />
      <input type="hidden" name="id" value={svc?.id ?? ''} />
      <h1>{isNew ? t('admin.newService') : svc!.names[locale] ?? svc!.names.en}</h1>
      {error ? <div className="alert bad">{t('admin.segments')}</div> : null}
      <label>{t('admin.category')}</label>
      <select name="cat" defaultValue={cats.find((c) => c.id === svc?.category_id)?.code ?? 'hair'}>
        {cats.map((c) => <option key={c.code} value={c.code}>{t(`cat.${c.code}`)}</option>)}
      </select>
      <div className="grid2">
        <div><label>{t('admin.nameEn')}</label><input name="name_en" required defaultValue={svc?.names.en ?? ''} /></div>
        <div><label>{t('admin.nameEs')}</label><input name="name_es" defaultValue={svc?.names.es ?? ''} /></div>
      </div>
      <label>{t('admin.descEn')}</label>
      <textarea name="desc_en" rows={2} defaultValue={svc?.descriptions.en ?? ''} />
      <label>{t('admin.descEs')}</label>
      <textarea name="desc_es" rows={2} defaultValue={svc?.descriptions.es ?? ''} />
      <div className="grid2">
        <div><label>{t('admin.priceFrom')}</label><input name="price_from" inputMode="decimal" defaultValue={price(svc?.price_from_cents)} /></div>
        <div><label>{t('admin.priceTo')}</label><input name="price_to" inputMode="decimal" defaultValue={price(svc?.price_to_cents)} /></div>
      </div>
      <label className="check"><input type="checkbox" name="price_open" defaultChecked={svc?.price_open ?? false} /> {t('admin.priceOpen')}</label>
      <div className="grid2">
        <div><label>{t('admin.promo')} (EN)</label><input name="promo_en" defaultValue={svc?.promo?.en ?? ''} /></div>
        <div><label>{t('admin.promo')} (ES)</label><input name="promo_es" defaultValue={svc?.promo?.es ?? ''} /></div>
      </div>
      <label className="check"><input type="checkbox" name="visible" defaultChecked={svc?.visible ?? true} /> {t('common.visible')}</label>

      <h2>{t('admin.segments')}</h2>
      {rows.map((g, i) => (
        <fieldset key={i}>
          <legend>{t('admin.segment')} {i + 1}</legend>
          <div className="grid2">
            <input name="seg_en" placeholder={t('admin.nameEn')} defaultValue={g.label?.en ?? ''} />
            <input name="seg_es" placeholder={t('admin.nameEs')} defaultValue={g.label?.es ?? ''} />
          </div>
          <div className="grid2">
            <input name="seg_min" type="number" min={5} max={480} step={5} placeholder={t('common.min')} defaultValue={g.duration_min ?? ''} />
            <select name="seg_kind" defaultValue={g.resource_kind ?? ''}>
              <option value="">{t('admin.resourceKind')}: —</option>
              <option value="wash">{t('admin.kind.wash')}</option>
              <option value="nails">{t('admin.kind.nails')}</option>
              <option value="other">{t('admin.kind.other')}</option>
            </select>
          </div>
          <label className="check"><input type="checkbox" name="seg_rest" value={i} defaultChecked={g.is_rest ?? false} /> {t('admin.isRest')}</label>
          <label className="check"><input type="checkbox" name="seg_nostaff" value={i} defaultChecked={g.uses_staff === false} /> ¬ {t('admin.usesStaff')}</label>
        </fieldset>
      ))}
      <button className="btn primary block">{t('common.save')}</button>
      {svc ? (
        <button className="btn danger block" formAction={archiveService} name="id" value={svc.id} formNoValidate>
          {t('common.delete')}
        </button>
      ) : null}
    </form>
  );
}
