import Link from 'next/link';
import { requireRole } from '@/lib/server/context';
import { all } from '@/lib/server/db';
import { addDays, dayBounds, formatDate, formatTime, todayIn } from '@/lib/engine/time';
import { BlockForm, loadDay, Timeline } from '@/components/Agenda';

/** Whole salon by stylist and by shared area. */
export default async function SalonAgenda({ params, searchParams }: PageProps<'/s/[salon]/admin/agenda'>) {
  const { salon: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireRole(slug, 'manager');
  const { salon, t, base, locale } = ctx;
  const tz = salon.timezone;
  const day = typeof sp.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sp.day) ? sp.day : todayIn(tz);
  const view = sp.view === 'areas' ? 'areas' : 'staff';
  const items = await loadDay(ctx, day);
  const staff = await all<{ id: string; display_name: string }>(`select id, display_name from staff where salon_id = ? and active = 1 order by display_name`, salon.id);
  const resources = await all<{ id: string; name: string }>(`select id, name from resources where salon_id = ? and active = 1 order by name`, salon.id);
  const { start, end } = dayBounds(day, tz);
  const areaOcc = await all<{ resource_id: string; s: number; e: number; appointment_id: string | null; client_name: string | null }>(
    `select o.resource_id, o.start_ms s, o.end_ms e, o.appointment_id, a.client_name from occupancies o left join appointments a on a.id = o.appointment_id
     where o.salon_id = ? and o.active = 1 and o.resource_id is not null and o.start_ms < ? and o.end_ms > ? order by o.start_ms`,
    salon.id, end, start,
  );
  const q = (d: string, v = view) => `${base}/admin/agenda?day=${d}&view=${v}`;
  return (
    <>
      <div className="row between">
        <h1 style={{ margin: 0 }}>{formatDate(start + 12 * 3_600_000, tz, locale)}</h1>
        <div className="row">
          <Link className="btn small" href={q(addDays(day, -1, tz))}>‹</Link>
          <Link className="btn small" href={q(todayIn(tz))}>{t('staff.today')}</Link>
          <Link className="btn small" href={q(addDays(day, 1, tz))}>›</Link>
        </div>
      </div>
      {sp.error ? <div className="alert bad">{t('staff.clash')}</div> : null}
      <nav className="tabs" style={{ marginTop: 10 }}>
        <Link href={q(day, 'staff')} aria-current={view === 'staff' ? 'page' : undefined}>{t('admin.byStaff')}</Link>
        <Link href={q(day, 'areas')} aria-current={view === 'areas' ? 'page' : undefined}>{t('admin.byArea')}</Link>
      </nav>
      <BlockForm ctx={ctx} day={day} back={`${base}/admin/agenda`} staff={staff} resources={resources} />
      {view === 'staff'
        ? staff.map((s) => (
            <section key={s.id}>
              <h2>{s.display_name}</h2>
              <Timeline ctx={ctx} items={items.filter((i) => i.staffId === s.id)} shell="admin" />
            </section>
          ))
        : resources.map((r) => (
            <section key={r.id}>
              <h2>{r.name}</h2>
              <ul className="list">
                {areaOcc.filter((o) => o.resource_id === r.id).map((o, i) => (
                  <li key={i}>
                    {formatTime(o.s, tz, locale)}–{formatTime(o.e, tz, locale)} ·{' '}
                    {o.appointment_id ? <Link href={`${base}/admin/cita/${o.appointment_id}`}>{o.client_name}</Link> : t('staff.blockKind.block')}
                  </li>
                ))}
              </ul>
            </section>
          ))}
    </>
  );
}
