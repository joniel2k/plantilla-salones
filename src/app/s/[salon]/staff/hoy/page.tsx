import { requireRole } from '@/lib/server/context';
import { todayIn, formatDate, nowMs } from '@/lib/engine/time';
import { loadDay, SharedAreas, Timeline } from '@/components/Agenda';

export default async function Today({ params }: PageProps<'/s/[salon]/staff/hoy'>) {
  const { salon } = await params;
  const ctx = await requireRole(salon, 'stylist');
  const day = todayIn(ctx.salon.timezone);
  const items = ctx.staffId ? await loadDay(ctx, day, ctx.staffId) : [];
  return (
    <>
      <h1>
        {ctx.t('staff.today')} · <small>{formatDate(nowMs(), ctx.salon.timezone, ctx.locale)}</small>
      </h1>
      <SharedAreas ctx={ctx} />
      {ctx.staffId ? <Timeline ctx={ctx} items={items} shell="staff" /> : <p className="muted">{ctx.t('common.none')}</p>}
    </>
  );
}
