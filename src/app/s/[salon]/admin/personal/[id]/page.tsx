import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/server/context';
import { all, first } from '@/lib/server/db';
import { getServices, t10n, type L10n } from '@/lib/server/salon';
import { HoursFields } from '@/components/HoursFields';
import { saveStaff } from '../../../manage-actions';

export default async function EditStaff({ params }: PageProps<'/s/[salon]/admin/personal/[id]'>) {
  const { salon: slug, id } = await params;
  const { salon, t, base, locale } = await requireRole(slug, 'manager');
  const isNew = id === 'nuevo';
  const st = isNew ? null : await first<{ id: string; display_name: string; color: string; commission_pct: number; bio: string; visible: number; active: number; email: string | null }>(
    `select s.*, u.email from staff s left join users u on u.id = s.user_id where s.id = ? and s.salon_id = ?`, id, salon.id,
  );
  if (!isNew && !st) notFound();
  const bio = (st ? JSON.parse(st.bio) : {}) as L10n;
  const [hours, mine, services] = await Promise.all([
    st ? all<{ weekday: number; starts: string; ends: string }>(`select weekday, starts, ends from staff_hours where staff_id = ?`, id) : [],
    st ? all<{ service_id: string; duration_adjust_min: number }>(`select service_id, duration_adjust_min from staff_services where staff_id = ?`, id) : [],
    getServices(salon.id, { all: true }),
  ]);
  return (
    <form action={saveStaff} className="stack">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="base" value={base} />
      <input type="hidden" name="id" value={st?.id ?? ''} />
      <h1>{st?.display_name ?? t('admin.newStaff')}</h1>
      <label>{t('common.name')}</label>
      <input name="name" required defaultValue={st?.display_name ?? ''} />
      <label>{t('admin.loginEmail')}</label>
      <input name="email" type="email" defaultValue={st?.email ?? ''} />
      <div className="grid2">
        <div><label>{t('admin.color')}</label><input type="color" name="color" defaultValue={st?.color ?? '#888888'} /></div>
        <div><label>{t('admin.commission')}</label><input type="number" name="commission" min={0} max={100} step={0.5} defaultValue={st?.commission_pct ?? 0} /></div>
      </div>
      <div className="grid2">
        <div><label>Bio (EN)</label><textarea name="bio_en" rows={2} defaultValue={bio.en ?? ''} /></div>
        <div><label>Bio (ES)</label><textarea name="bio_es" rows={2} defaultValue={bio.es ?? ''} /></div>
      </div>
      <label className="check"><input type="checkbox" name="visible" defaultChecked={st ? !!st.visible : true} /> {t('common.visible')}</label>
      {st ? <label className="check"><input type="checkbox" name="active" defaultChecked={!!st.active} /> {t('common.active')}</label> : null}
      <h2>{t('admin.hours')}</h2>
      <HoursFields locale={locale} prefix="h" rows={hours.map((h) => ({ weekday: h.weekday, from: h.starts, to: h.ends }))} />
      <h2>{t('admin.servicesDone')}</h2>
      <table>
        <thead><tr><th /><th>{t('book.service')}</th><th>{t('admin.durationAdjust')}</th></tr></thead>
        <tbody>
          {services.map((s) => {
            const m = mine.find((x) => x.service_id === s.id);
            return (
              <tr key={s.id}>
                <td><input type="checkbox" name={`svc_${s.id}`} defaultChecked={!!m} /></td>
                <td>{t10n(s.names, locale)}</td>
                <td><input type="number" name={`adj_${s.id}`} defaultValue={m?.duration_adjust_min ?? 0} min={-60} max={120} step={5} style={{ width: 90 }} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button className="btn primary block">{t('common.save')}</button>
    </form>
  );
}
