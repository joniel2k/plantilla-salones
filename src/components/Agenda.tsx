import Link from 'next/link';
import type { SalonCtx } from '@/lib/server/context';
import { all } from '@/lib/server/db';
import { expireHolds } from '@/lib/server/booking';
import { dayBounds, formatTime, nowMs } from '@/lib/engine/time';
import { t10n, type L10n } from '@/lib/server/salon';
import { addBlock as addBlockAction, removeBlock } from '@/app/s/[salon]/manage-actions';

export type AgendaItem = {
  kind: 'appt' | 'block'; id: string; start: number; end: number; title: string; sub: string; status?: string;
  staffId: string | null; resourceId: string | null; color?: string;
};

/** Appointments and blocks of a salon day, optionally for one stylist. */
export async function loadDay(ctx: SalonCtx, day: string, staffId?: string | null): Promise<AgendaItem[]> {
  const { salon, locale, t } = ctx;
  const { start, end } = dayBounds(day, salon.timezone);
  await expireHolds(salon.id);
  const appts = await all<{ id: string; starts_at: number; ends_at: number; status: string; names: string; client_name: string; staff_id: string; color: string; staff: string; origin: string }>(
    `select a.id, a.starts_at, a.ends_at, a.status, s.names, a.client_name, a.staff_id, st.color, st.display_name staff, a.origin
     from appointments a join services s on s.id = a.service_id left join staff st on st.id = a.staff_id
     where a.salon_id = ? and a.starts_at < ? and a.ends_at > ? and a.status in ('held','confirmed','in_progress','completed','no_show')
     ${staffId ? 'and a.staff_id = ?' : ''} order by a.starts_at`,
    salon.id, end, start, ...(staffId ? [staffId] : []),
  );
  const blocks = await all<{ id: string; starts_at: number; ends_at: number; kind: string; reason: string | null; staff_id: string | null; resource_id: string | null }>(
    `select id, starts_at, ends_at, kind, reason, staff_id, resource_id from blocks
     where salon_id = ? and starts_at < ? and ends_at > ? ${staffId ? 'and staff_id = ?' : ''} order by starts_at`,
    salon.id, end, start, ...(staffId ? [staffId] : []),
  );
  return [
    ...appts.map((a) => ({
      kind: 'appt' as const, id: a.id, start: a.starts_at, end: a.ends_at, status: a.status, staffId: a.staff_id, resourceId: null, color: a.color,
      title: `${a.client_name} · ${t10n(JSON.parse(a.names) as L10n, locale)}`, sub: `${a.staff} · ${t(`origin.${a.origin}` as never)}`,
    })),
    ...blocks.map((b) => ({
      kind: 'block' as const, id: b.id, start: b.starts_at, end: b.ends_at, staffId: b.staff_id, resourceId: b.resource_id,
      title: t(`staff.blockKind.${b.kind}` as never), sub: b.reason ?? '',
    })),
  ].sort((a, b) => a.start - b.start);
}

export function Timeline({ ctx, items, shell }: { ctx: SalonCtx; items: AgendaItem[]; shell: 'staff' | 'admin' }) {
  const { salon, base, t, locale } = ctx;
  if (!items.length) return <p className="muted">{t('common.none')}</p>;
  return (
    <div className="timeline">
      {items.map((i) =>
        i.kind === 'appt' ? (
          <Link key={i.id} href={`${base}/${shell}/cita/${i.id}`} className="tl-item" style={{ ['--c' as string]: i.color }}>
            <span className="tl-time">{formatTime(i.start, salon.timezone, locale)}</span>
            <b>{i.title}</b> <span className="badge">{t(`status.${i.status}` as never)}</span>
            <br />
            <small>
              {formatTime(i.start, salon.timezone, locale)}–{formatTime(i.end, salon.timezone, locale)} · {i.sub}
            </small>
          </Link>
        ) : (
          <div key={i.id} className="tl-item block">
            <span className="tl-time">{formatTime(i.start, salon.timezone, locale)}</span>
            <div className="row between">
              <span>
                <b>{i.title}</b> {i.sub ? `· ${i.sub}` : ''}
                <br />
                <small>{formatTime(i.start, salon.timezone, locale)}–{formatTime(i.end, salon.timezone, locale)}</small>
              </span>
              <form action={removeBlock}>
                <input type="hidden" name="slug" value={salon.slug} />
                <input type="hidden" name="id" value={i.id} />
                <button className="btn small">{t('common.delete')}</button>
              </form>
            </div>
          </div>
        ),
      )}
    </div>
  );
}

/** Traffic light for shared areas: busy now or free, and until when. */
export async function SharedAreas({ ctx }: { ctx: SalonCtx }) {
  const { salon, t, locale } = ctx;
  const now = nowMs();
  const res = await all<{ id: string; name: string; kind: string }>(`select id, name, kind from resources where salon_id = ? and active = 1 order by name`, salon.id);
  const occ = await all<{ resource_id: string; s: number; e: number }>(
    `select resource_id, start_ms s, end_ms e from occupancies where salon_id = ? and active = 1 and resource_id is not null and end_ms > ? and start_ms < ?
     order by start_ms`,
    salon.id, now, now + 12 * 3_600_000,
  );
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>{t('staff.shared')}</h3>
      <ul className="list">
        {res.map((r) => {
          const mine = occ.filter((o) => o.resource_id === r.id);
          const current = mine.find((o) => o.s <= now && o.e > now);
          const nextUse = mine.find((o) => o.s > now);
          return (
            <li key={r.id} className="row between">
              <span>
                <span className={`light ${current ? 'busy' : 'free'}`} />
                {r.name} <small>({t(`admin.kind.${r.kind}` as never)})</small>
              </span>
              <small>
                {current
                  ? `${t('staff.busy')} → ${formatTime(current.e, salon.timezone, locale)}`
                  : nextUse
                    ? `${t('staff.free')} → ${formatTime(nextUse.s, salon.timezone, locale)}`
                    : t('staff.free')}
              </small>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function BlockForm({ ctx, day, back, staff, resources }: {
  ctx: SalonCtx; day: string; back: string; staff?: { id: string; display_name: string }[]; resources?: { id: string; name: string }[];
}) {
  const { salon, t } = ctx;
  return (
    <details className="card">
      <summary>{t('staff.newBlock')}</summary>
      <form action={addBlockAction} className="stack">
        <input type="hidden" name="slug" value={salon.slug} />
        <input type="hidden" name="back" value={back} />
        <label>{t('common.day')}</label>
        <input type="date" name="day" defaultValue={day} required />
        <div className="grid2">
          <div>
            <label>{t('common.from')}</label>
            <input type="time" name="from" required step={300} />
          </div>
          <div>
            <label>{t('common.to')}</label>
            <input type="time" name="to" required step={300} />
          </div>
        </div>
        <select name="kind" defaultValue="break">
          {(['break', 'block', 'closure'] as const).map((k) => (
            <option key={k} value={k}>{t(`staff.blockKind.${k}`)}</option>
          ))}
        </select>
        {staff ? (
          <select name="staffId" defaultValue="">
            <option value="">{t('book.stylist')}…</option>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
          </select>
        ) : null}
        {resources?.length ? (
          <select name="resourceId" defaultValue="">
            <option value="">{t('admin.resourceKind')}…</option>
            {resources.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        ) : null}
        <input name="reason" placeholder={t('common.reason')} maxLength={200} />
        <button className="btn primary">{t('common.save')}</button>
      </form>
    </details>
  );
}
