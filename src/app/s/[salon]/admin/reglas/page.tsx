import { requireRole } from '@/lib/server/context';
import { all } from '@/lib/server/db';
import { getOpeningHours } from '@/lib/server/salon';
import { HoursFields } from '@/components/HoursFields';
import { addException, removeException, saveRules } from '../../manage-actions';

export default async function Rules({ params }: PageProps<'/s/[salon]/admin/reglas'>) {
  const { salon: slug } = await params;
  const { salon, settings: st, t, locale } = await requireRole(slug, 'manager');
  const hours = await getOpeningHours(salon.id);
  const exc = await all<{ id: number; day: string; closed: number; opens: string | null; closes: string | null; note: string | null }>(
    `select * from opening_exceptions where salon_id = ? order by day`, salon.id,
  );
  const num = (name: string, label: string, v: number, min: number, max: number, step = 1) => (
    <div><label>{label}</label><input type="number" name={name} defaultValue={v} min={min} max={max} step={step} /></div>
  );
  return (
    <>
      <form action={saveRules} className="stack">
        <input type="hidden" name="slug" value={slug} />
        <h1>{t('admin.rules')}</h1>
        <div className="grid2">
          <div>
            <label>{t('admin.granularity')}</label>
            <select name="granularity_min" defaultValue={st.granularity_min}>
              {[5, 10, 15, 20, 30].map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>
          {num('hold_min', t('admin.holdMin'), st.hold_min, 1, 30)}
          {num('cancel_until_hours', t('admin.cancelUntil'), st.cancel_until_hours, 0, 720)}
          {num('book_ahead_days', t('admin.bookAhead'), st.book_ahead_days, 1, 365)}
          {num('max_gap_min', t('admin.maxGap'), st.max_gap_min, 0, 60, 5)}
          {num('buffer_min', t('admin.buffer'), st.buffer_min, 0, 60, 5)}
        </div>
        <label className="check"><input type="checkbox" name="release_rest" defaultChecked={st.release_rest} /> {t('admin.releaseRest')}</label>
        <label className="check"><input type="checkbox" name="allow_any_staff" defaultChecked={st.allow_any_staff} /> {t('admin.allowAny')}</label>
        <h2>{t('admin.openingHours')}</h2>
        <HoursFields locale={locale} prefix="o" rows={hours.map((h) => ({ weekday: h.weekday, from: h.opens, to: h.closes }))} />
        <button className="btn primary block">{t('common.save')}</button>
      </form>
      <h2>{t('common.closed')} / {t('admin.openingHours')}</h2>
      <ul className="list">
        {exc.map((e) => (
          <li key={e.id} className="row between">
            <span>{e.day} · {e.closed ? t('common.closed') : `${e.opens}–${e.closes}`} {e.note ? `· ${e.note}` : ''}</span>
            <form action={removeException}>
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="id" value={e.id} />
              <button className="btn small">{t('common.delete')}</button>
            </form>
          </li>
        ))}
      </ul>
      <form action={addException} className="card stack">
        <input type="hidden" name="slug" value={slug} />
        <input type="date" name="day" required />
        <div className="grid2">
          <input type="time" name="opens" placeholder={t('common.from')} />
          <input type="time" name="closes" placeholder={t('common.to')} />
        </div>
        <input name="note" placeholder={t('common.note')} />
        <button className="btn">{t('common.add')}</button>
      </form>
    </>
  );
}
