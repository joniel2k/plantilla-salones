import { requireRole } from '@/lib/server/context';
import { all } from '@/lib/server/db';
import { t10n, type L10n } from '@/lib/server/salon';
import { saveStaffHours } from '../../manage-actions';
import { HoursFields } from '@/components/HoursFields';

export default async function StaffProfile({ params }: PageProps<'/s/[salon]/staff/perfil'>) {
  const { salon } = await params;
  const ctx = await requireRole(salon, 'stylist');
  const { t, locale } = ctx;
  if (!ctx.staffId) return <p className="muted">{t('common.none')}</p>;
  const hours = await all<{ weekday: number; starts: string; ends: string }>(`select weekday, starts, ends from staff_hours where staff_id = ?`, ctx.staffId);
  const svcs = await all<{ id: string; names: string; adj: number }>(
    `select s.id, s.names, ss.duration_adjust_min adj from staff_services ss join services s on s.id = ss.service_id
     where ss.staff_id = ? and s.active = 1 order by s.position`,
    ctx.staffId,
  );
  return (
    <form action={saveStaffHours} className="stack">
      <input type="hidden" name="slug" value={salon} />
      <h1>{t('staff.myHours')}</h1>
      <HoursFields locale={locale} prefix="h" rows={hours.map((h) => ({ weekday: h.weekday, from: h.starts, to: h.ends }))} />
      <h2>{t('staff.myServices')}</h2>
      <table>
        <thead>
          <tr><th>{t('book.service')}</th><th>{t('admin.durationAdjust')}</th></tr>
        </thead>
        <tbody>
          {svcs.map((s) => (
            <tr key={s.id}>
              <td>{t10n(JSON.parse(s.names) as L10n, locale)}</td>
              <td><input type="number" name={`adj_${s.id}`} defaultValue={s.adj} min={-60} max={120} step={5} style={{ width: 90 }} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn primary">{t('common.save')}</button>
    </form>
  );
}
