import Link from 'next/link';
import { redirect } from 'next/navigation';
import { salonContext } from '@/lib/server/context';
import { all } from '@/lib/server/db';
import { formatDateTime, nowMs } from '@/lib/engine/time';
import { t10n, type L10n } from '@/lib/server/salon';
import { cancelMine } from '../../actions';
import { ConfirmButton } from '@/components/ConfirmButton';

type Row = {
  id: string; starts_at: number | null; status: string; names: string; staff: string | null;
  manager_note: string | null; cancel_reason: string | null; preferred_day: string | null;
};

export default async function Mine({ params }: PageProps<'/s/[salon]/mis-citas'>) {
  const { salon: slug } = await params;
  const { salon, settings, user, base, t, locale } = await salonContext(slug);
  if (!user) redirect(`${base}/entrar?next=mis-citas`);
  const rows = await all<Row>(
    `select a.id, a.starts_at, a.status, s.names, st.display_name staff, a.manager_note, a.cancel_reason, a.preferred_day
     from appointments a join services s on s.id = a.service_id left join staff st on st.id = a.staff_id
     where a.salon_id = ? and a.client_user_id = ? and a.status not in ('held','expired')
     order by a.starts_at desc limit 100`,
    salon.id, user.id,
  );
  const now = nowMs();
  const windowMs = settings.cancel_until_hours * 3_600_000;
  const upcoming = rows.filter((r) => r.status === 'pending_placement' || (r.starts_at! > now && ['confirmed', 'in_progress'].includes(r.status))).reverse();
  const past = rows.filter((r) => !upcoming.includes(r));
  const badge = (s: string) => (s === 'confirmed' ? 'ok' : s === 'cancelled' || s === 'no_show' ? 'bad' : 'warn');

  return (
    <>
      <h1>{t('nav.myAppointments')}</h1>
      <h2>{t('mine.upcoming')}</h2>
      {!upcoming.length ? (
        <p className="muted">
          {t('mine.empty')} <Link href={`${base}/reservar`}>{t('home.book')}</Link>
        </p>
      ) : (
        upcoming.map((a) => {
          const canChange = a.status === 'confirmed' && a.starts_at! - now >= windowMs;
          return (
            <div key={a.id} className="card">
              <div className="row between">
                <b>{t10n(JSON.parse(a.names) as L10n, locale)}</b>
                <span className={`badge ${badge(a.status)}`}>{t(`status.${a.status}` as never)}</span>
              </div>
              <p>{a.starts_at ? formatDateTime(a.starts_at, salon.timezone, locale) : a.preferred_day}</p>
              {a.staff ? <p className="muted">{a.staff}</p> : null}
              {a.manager_note ? (
                <p className="alert">
                  {t('mine.salonNote')}: {a.manager_note}
                </p>
              ) : null}
              {a.status === 'confirmed' ? (
                canChange ? (
                  <div className="row">
                    <Link className="btn small" href={`${base}/reservar?reschedule=${a.id}`}>
                      {t('mine.reschedule')}
                    </Link>
                    <form action={cancelMine}>
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="id" value={a.id} />
                      <ConfirmButton className="btn small danger" message={t('mine.cancelConfirm')}>
                        {t('mine.cancel')}
                      </ConfirmButton>
                    </form>
                  </div>
                ) : (
                  <>
                    <div className="row">
                      <button className="btn small" disabled>{t('mine.reschedule')}</button>
                      <button className="btn small" disabled>{t('mine.cancel')}</button>
                    </div>
                    <p className="muted">
                      {t('mine.tooLate', { h: settings.cancel_until_hours })}{' '}
                      {salon.contact.phone ? <a href={`tel:${salon.contact.phone}`}>{salon.contact.phone}</a> : null}{' '}
                      {salon.contact.email ? <a href={`mailto:${salon.contact.email}`}>{salon.contact.email}</a> : null}
                    </p>
                  </>
                )
              ) : null}
            </div>
          );
        })
      )}
      <h2>{t('mine.past')}</h2>
      <ul className="list">
        {past.map((a) => (
          <li key={a.id} className="row between">
            <span>
              {t10n(JSON.parse(a.names) as L10n, locale)}
              <br />
              <small>{a.starts_at ? formatDateTime(a.starts_at, salon.timezone, locale) : '—'}</small>
            </span>
            <span className={`badge ${badge(a.status)}`}>{t(`status.${a.status}` as never)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
