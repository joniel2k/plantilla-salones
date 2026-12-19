import { requireRole } from '@/lib/server/context';
import { all } from '@/lib/server/db';
import { saveResource } from '../../manage-actions';

/** One row per physical unit: two wash basins = two rows. */
export default async function Spaces({ params }: PageProps<'/s/[salon]/admin/espacios'>) {
  const { salon: slug } = await params;
  const { salon, t } = await requireRole(slug, 'manager');
  const res = await all<{ id: string; kind: string; name: string; active: number }>(`select * from resources where salon_id = ? order by kind, name`, salon.id);
  const kindSelect = (v?: string) => (
    <select name="kind" defaultValue={v ?? 'wash'}>
      {(['wash', 'nails', 'other'] as const).map((k) => <option key={k} value={k}>{t(`admin.kind.${k}`)}</option>)}
    </select>
  );
  return (
    <>
      <h1>{t('admin.spaces')}</h1>
      {res.map((r) => (
        <form key={r.id} action={saveResource} className="card row">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="id" value={r.id} />
          <input name="name" defaultValue={r.name} className="grow" style={{ width: 'auto' }} />
          {kindSelect(r.kind)}
          <label className="check"><input type="checkbox" name="active" defaultChecked={!!r.active} /> {t('common.active')}</label>
          <button className="btn small">{t('common.save')}</button>
        </form>
      ))}
      <h2>{t('admin.newSpace')}</h2>
      <form action={saveResource} className="card row">
        <input type="hidden" name="slug" value={slug} />
        <input name="name" required placeholder={t('common.name')} className="grow" style={{ width: 'auto' }} />
        {kindSelect()}
        <button className="btn small primary">{t('common.add')}</button>
      </form>
    </>
  );
}
