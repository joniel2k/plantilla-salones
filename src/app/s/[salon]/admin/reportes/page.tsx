import { nowMs } from '@/lib/engine/time';
import { requireRole } from '@/lib/server/context';
import { all, first } from '@/lib/server/db';
import { t10n, type L10n } from '@/lib/server/salon';

/** Last 30 days. Revenue is an estimate from the base price ("from" price for ranges). */
export default async function Reports({ params }: PageProps<'/s/[salon]/admin/reportes'>) {
  const { salon: slug } = await params;
  const { salon, t, locale } = await requireRole(slug, 'manager');
  const since = nowMs() - 30 * 86_400_000;
  const money = (c: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: salon.currency }).format(c / 100);
  const [totals, top, byStaff, byOrigin] = await Promise.all([
    first<{ n: number; cents: number; noshow: number; cancelled: number }>(
      `select sum(a.status = 'completed') n, coalesce(sum(case when a.status = 'completed' then s.price_from_cents end), 0) cents,
         sum(a.status = 'no_show') noshow, sum(a.status = 'cancelled') cancelled
       from appointments a join services s on s.id = a.service_id where a.salon_id = ? and a.starts_at >= ? and a.starts_at < ?`,
      salon.id, since, nowMs()),
    all<{ names: string; n: number }>(
      `select s.names, count(*) n from appointments a join services s on s.id = a.service_id
       where a.salon_id = ? and a.starts_at >= ? and a.status in ('confirmed','in_progress','completed') group by s.id order by n desc limit 8`,
      salon.id, since),
    all<{ name: string; n: number; cents: number; pct: number }>(
      `select st.display_name name, count(*) n, coalesce(sum(s.price_from_cents), 0) cents, st.commission_pct pct
       from appointments a join services s on s.id = a.service_id join staff st on st.id = a.staff_id
       where a.salon_id = ? and a.starts_at >= ? and a.status = 'completed' group by st.id order by cents desc`,
      salon.id, since),
    all<{ origin: string; n: number }>(
      `select origin, count(*) n from appointments where salon_id = ? and created_at >= ? and status not in ('held','expired') group by origin`,
      salon.id, since),
  ]);
  return (
    <>
      <h1>{t('admin.reports')} · <small>{t('admin.last30')}</small></h1>
      <div className="stats">
        <div className="stat"><small>{t('admin.revenue')}</small><b>{money(totals?.cents ?? 0)}</b></div>
        <div className="stat"><small>{t('status.completed')}</small><b>{totals?.n ?? 0}</b></div>
        <div className="stat"><small>{t('status.no_show')}</small><b>{totals?.noshow ?? 0}</b></div>
        <div className="stat"><small>{t('status.cancelled')}</small><b>{totals?.cancelled ?? 0}</b></div>
      </div>
      <h2>{t('admin.topServices')}</h2>
      <table><tbody>{top.map((r, i) => <tr key={i}><td>{t10n(JSON.parse(r.names) as L10n, locale)}</td><td>{r.n}</td></tr>)}</tbody></table>
      <h2>{t('admin.commissions')}</h2>
      <table>
        <thead><tr><th>{t('book.stylist')}</th><th>{t('admin.appointments')}</th><th>{t('admin.revenue')}</th><th>%</th><th>{t('admin.commissions')}</th></tr></thead>
        <tbody>{byStaff.map((r, i) => <tr key={i}><td>{r.name}</td><td>{r.n}</td><td>{money(r.cents)}</td><td>{r.pct}</td><td>{money(Math.round((r.cents * r.pct) / 100))}</td></tr>)}</tbody>
      </table>
      <h2>{t('staff.origin')}</h2>
      <table><tbody>{byOrigin.map((r) => <tr key={r.origin}><td>{t(`origin.${r.origin}` as never)}</td><td>{r.n}</td></tr>)}</tbody></table>
    </>
  );
}
