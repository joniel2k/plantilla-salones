import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { SalonCtx } from '@/lib/server/context';
import { all, first } from '@/lib/server/db';
import { formatDateTime, formatTime } from '@/lib/engine/time';
import { t10n, type L10n } from '@/lib/server/salon';
import { apptAdjust, apptCancel, apptNote, apptStatus } from '@/app/s/[salon]/manage-actions';

type Appt = {
  id: string; starts_at: number | null; ends_at: number | null; status: string; origin: string; names: string;
  staff_id: string | null; staff: string | null; client_name: string; client_email: string | null; client_phone: string | null;
  client_note: string | null; internal_note: string | null; manager_note: string | null; cancel_reason: string | null;
  forced: number; preferred_day: string | null;
};

/** Detail and actions for one appointment, shared by the stylist and manager shells. */
export async function AppointmentPanel({ ctx, id, shell, error }: { ctx: SalonCtx; id: string; shell: 'staff' | 'admin'; error?: string }) {
  const { salon, base, t, locale } = ctx;
  const a = await first<Appt>(
    `select a.*, s.names, st.display_name staff from appointments a join services s on s.id = a.service_id
     left join staff st on st.id = a.staff_id where a.id = ? and a.salon_id = ?`,
    id, salon.id,
  );
  if (!a) notFound();
  const occ = await all<{ staff_id: string | null; resource: string | null; s: number; e: number }>(
    `select o.staff_id, r.name resource, o.start_ms s, o.end_ms e from occupancies o left join resources r on r.id = o.resource_id
     where o.appointment_id = ? order by o.start_ms`,
    id,
  );
  const back = `${base}/${shell}/cita/${id}`;
  const hidden = (
    <>
      <input type="hidden" name="slug" value={salon.slug} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  const live = ['confirmed', 'in_progress', 'held'].includes(a.status);
  const statusBtn = (action: string, label: string) => (
    <form action={apptStatus}>
      {hidden}
      <input type="hidden" name="action" value={action} />
      <button className="btn small">{label}</button>
    </form>
  );

  return (
    <div className="stack">
      {error ? <div className="alert bad">{t('staff.clash')}</div> : null}
      <div className="row between">
        <h1 style={{ margin: 0 }}>{t10n(JSON.parse(a.names) as L10n, locale)}</h1>
        <span className="badge">{t(`status.${a.status}` as never)}</span>
      </div>
      <p>
        {a.starts_at ? formatDateTime(a.starts_at, salon.timezone, locale) : a.preferred_day} {a.ends_at ? `– ${formatTime(a.ends_at, salon.timezone, locale)}` : ''}
      </p>
      <p className="muted">
        {a.staff ?? '—'} · {t(`origin.${a.origin}` as never)} {a.forced ? <span className="badge warn">forced</span> : null}
      </p>
      <div className="card">
        <b>{a.client_name}</b>
        <br />
        {a.client_phone ? <a href={`tel:${a.client_phone}`}>{a.client_phone}</a> : null} {a.client_email ? <small>{a.client_email}</small> : null}
        {a.client_note ? <p>“{a.client_note}”</p> : null}
      </div>
      {occ.length ? (
        <table>
          <tbody>
            {occ.map((o, i) => (
              <tr key={i}>
                <td>{formatTime(o.s, salon.timezone, locale)}–{formatTime(o.e, salon.timezone, locale)}</td>
                <td>{o.resource ?? a.staff}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {a.manager_note ? <p className="alert">{a.manager_note}</p> : null}
      {a.cancel_reason ? <p className="alert bad">{a.cancel_reason}</p> : null}

      {live || a.status === 'pending_placement' ? (
        <div className="row">
          {a.status === 'held' ? statusBtn('confirm', t('staff.confirm')) : null}
          {a.status === 'confirmed' ? statusBtn('start', t('staff.start')) : null}
          {['confirmed', 'in_progress'].includes(a.status) ? statusBtn('complete', t('staff.complete')) : null}
          {a.status === 'confirmed' ? statusBtn('no_show', t('staff.noShow')) : null}
          <Link className="btn small" href={`${base}/${shell}/mover/${id}`}>
            {a.status === 'pending_placement' ? t('admin.place') : t('staff.move')}
          </Link>
        </div>
      ) : null}

      {['confirmed', 'in_progress'].includes(a.status) ? (
        <form action={apptAdjust} className="card">
          {hidden}
          <label>{t('staff.adjust')}</label>
          <div className="row">
            {[-15, -5, 5, 10, 15, 30].map((d) => (
              <button key={d} name="delta" value={d} className="btn small">
                {d > 0 ? `+${d}` : d} {t('common.min')}
              </button>
            ))}
          </div>
        </form>
      ) : null}

      <form action={apptNote} className="card">
        {hidden}
        <label>{t('staff.internalNote')}</label>
        <textarea name="note" rows={2} defaultValue={a.internal_note ?? ''} maxLength={1000} />
        <button className="btn small" style={{ marginTop: 6 }}>{t('common.save')}</button>
      </form>

      {['held', 'confirmed', 'pending_placement'].includes(a.status) ? (
        <form action={apptCancel} className="card">
          {hidden}
          <label>{shell === 'admin' ? t('admin.moveNote') : t('staff.cancelWithReason')}</label>
          <input name="reason" required maxLength={300} />
          <button className="btn small danger" style={{ marginTop: 6 }}>{t('mine.cancel')}</button>
        </form>
      ) : null}
    </div>
  );
}
