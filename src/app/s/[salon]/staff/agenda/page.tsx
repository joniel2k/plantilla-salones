import Link from 'next/link';
import { requireRole } from '@/lib/server/context';
import { addDays, formatDate, todayIn, dayBounds } from '@/lib/engine/time';
import { BlockForm, loadDay, Timeline } from '@/components/Agenda';

export default async function Week({ params, searchParams }: PageProps<'/s/[salon]/staff/agenda'>) {
  const { salon } = await params;
  const sp = await searchParams;
  const ctx = await requireRole(salon, 'stylist');
  const { t, base, locale } = ctx;
  const tz = ctx.salon.timezone;
  const start = typeof sp.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : todayIn(tz);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i, tz));
  const lists = ctx.staffId ? await Promise.all(days.map((d) => loadDay(ctx, d, ctx.staffId))) : days.map(() => []);
  return (
    <>
      <div className="row between">
        <h1 style={{ margin: 0 }}>{t('staff.week')}</h1>
        <div className="row">
          <Link className="btn small" href={`${base}/staff/agenda?from=${addDays(start, -7, tz)}`}>‹</Link>
          <Link className="btn small" href={`${base}/staff/agenda?from=${addDays(start, 7, tz)}`}>›</Link>
        </div>
      </div>
      {sp.error ? <div className="alert bad">{t('staff.clash')}</div> : null}
      {ctx.staffId ? <BlockForm ctx={ctx} day={start} back={`${base}/staff/agenda`} /> : null}
      {days.map((d, i) => (
        <section key={d}>
          <h2>{formatDate(dayBounds(d, tz).start + 12 * 3_600_000, tz, locale)}</h2>
          <Timeline ctx={ctx} items={lists[i]} shell="staff" />
        </section>
      ))}
    </>
  );
}
