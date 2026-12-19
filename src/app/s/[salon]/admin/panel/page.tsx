import Link from 'next/link';
import { requireRole } from '@/lib/server/context';
import { all, first } from '@/lib/server/db';
import { dayBounds, formatDateTime, todayIn, nowMs } from '@/lib/engine/time';
import { t10n, type L10n } from '@/lib/server/salon';
import { pendingThatFit } from '@/lib/server/booking';

export default async function Panel({ params }: PageProps<'/s/[salon]/admin/panel'>) {
  const { salon: slug } = await params;
  const ctx = await requireRole(slug, 'manager');
  const { salon, t, base, locale } = ctx;
  const day = dayBounds(todayIn(salon.timezone), salon.timezone);
  const [count, booked, capacity, pending, escalated] = await Promise.all([
    first<{ n: number }>(`select count(*) n from appointments where salon_id = ? and starts_at >= ? and starts_at < ? and status in ('confirmed','in_progress','completed')`, salon.id, day.start, day.end),
    first<{ m: number }>(`select coalesce(sum(min(end_ms, ?) - max(start_ms, ?)),0)/60000.0 m from occupancies o join appointments a on a.id = o.appointment_id
      where o.salon_id = ? and o.active = 1 and o.staff_id is not null and o.start_ms < ? and o.end_ms > ?`, day.end, day.start, salon.id, day.end, day.start),
    first<{ m: number }>(`select coalesce(sum((cast(substr(h.ends,1,2) as int)*60 + cast(substr(h.ends,4,2) as int)) - (cast(substr(h.starts,1,2) as int)*60 + cast(substr(h.starts,4,2) as int))),0) m
      from staff_hours h join staff s on s.id = h.staff_id where s.salon_id = ? and s.active = 1 and h.weekday = ?`,
      salon.id, new Date(day.start + 12 * 3_600_000).getUTCDay() || 7),
    all<{ id: string; client_name: string; names: string; preferred_day: string; origin: string }>(
      `select a.id, a.client_name, s.names, a.preferred_day, a.origin from appointments a join services s on s.id = a.service_id
       where a.salon_id = ? and a.status = 'pending_placement' order by a.preferred_day`, salon.id),
    all<{ entity_id: string; action: string; note: string | null; created_at: number; name: string | null }>(
      `select l.entity_id, l.action, l.note, l.created_at, u.name from audit_log l left join users u on u.id = l.actor_user_id
       where l.salon_id = ? and l.entity = 'appointment' and l.action in ('move','create_forced','cancel','adjust_duration') and l.created_at > ?
       order by l.created_at desc limit 15`, salon.id, nowMs() - 7 * 86_400_000),
  ]);
  const fits = new Set(pending.length ? await pendingThatFit(salon.id) : []);
  const occupancy = capacity?.m ? Math.round(((booked?.m ?? 0) / capacity.m) * 100) : 0;
  return (
    <>
      <h1>{t('nav.panel')}</h1>
      <div className="stats">
        <div className="stat"><small>{t('admin.today')}</small><b>{count?.n ?? 0}</b>{t('admin.appointments')}</div>
        <div className="stat"><small>{t('admin.occupancy')}</small><b>{occupancy}%</b></div>
        <div className="stat"><small>{t('admin.pending')}</small><b>{pending.length}</b></div>
      </div>
      <h2>{t('admin.pending')}</h2>
      {pending.length ? (
        <ul className="list">
          {pending.map((p) => (
            <li key={p.id} className="row between">
              <span>
                <b>{p.client_name}</b> · {t10n(JSON.parse(p.names) as L10n, locale)}
                <br />
                <small>{p.preferred_day} · {t(`origin.${p.origin}` as never)}</small>{' '}
                {fits.has(p.id) ? <span className="badge ok">{t('admin.pendingFits')}</span> : null}
              </span>
              <Link className="btn small" href={`${base}/admin/mover/${p.id}`}>{t('admin.place')}</Link>
            </li>
          ))}
        </ul>
      ) : <p className="muted">{t('common.none')}</p>}
      <h2>{t('admin.escalated')}</h2>
      {escalated.length ? (
        <ul className="list">
          {escalated.map((e, i) => (
            <li key={i}>
              <Link href={`${base}/admin/cita/${e.entity_id}`}>{e.action}</Link> · {e.name ?? '—'} · <small>{formatDateTime(e.created_at, salon.timezone, locale)}</small>
              {e.note ? <><br /><small>{e.note}</small></> : null}
            </li>
          ))}
        </ul>
      ) : <p className="muted">{t('common.none')}</p>}
      <Link className="btn primary block" href={`${base}/admin/nueva`} style={{ marginTop: 16 }}>{t('nav.newAppointment')}</Link>
    </>
  );
}
