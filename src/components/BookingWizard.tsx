'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { translate, type Key } from '@/i18n/dict';
import {
  confirmHeld,
  fetchDays,
  fetchSlots,
  holdSlot,
  releaseHeld,
  rescheduleMine,
  searchClients,
  staffCreate,
  staffMove,
  staffPending,
} from '@/app/s/[salon]/actions';

export type WizardService = { id: string; cat: string; name: string; price: string | null; duration: number };
export type WizardStaff = { id: string; name: string };
type Slot = { start: string; end: string; staffId: string };
type Mode = 'client' | 'reschedule' | 'staff' | 'move';

/**
 * One booking flow for every role. It only ever shows times the server computed,
 * and the database has the final word when the time is taken.
 *   client      service → stylist → day → time → 5-minute hold → sign in → confirm
 *   reschedule  day → time → atomic move (client, inside the allowed window)
 *   staff       phone or walk-in booking, with optional force and "pending placement"
 *   move        staff/manager moving or placing an existing appointment, note required
 */
export function BookingWizard(props: {
  slug: string;
  base: string;
  locale: 'en' | 'es';
  tz: string;
  mode: Mode;
  services: WizardService[];
  categories: { code: string; label: string }[];
  staffByService: Record<string, WizardStaff[]>;
  allowAny: boolean;
  signedIn: boolean;
  initialServiceId?: string | null;
  initialStaffId?: string | null;
  appointmentId?: string | null;
  styleItemId?: string | null;
  resumeHold?: { id: string; serviceId: string; staffId: string; start: string; expiresAt: string } | null;
  role?: 'stylist' | 'manager' | null;
}) {
  const t = (k: Key, v?: Record<string, string | number>) => translate(props.locale, k, v);
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [serviceId, setServiceId] = useState<string | null>(props.resumeHold?.serviceId ?? props.initialServiceId ?? null);
  const service = props.services.find((s) => s.id === serviceId) ?? null;
  const [cat, setCat] = useState<string>(service?.cat ?? props.categories[0]?.code ?? 'hair');
  const staffOptions = serviceId ? (props.staffByService[serviceId] ?? []) : [];
  const [staffId, setStaffId] = useState<string | null | undefined>(
    props.resumeHold ? props.resumeHold.staffId : props.initialStaffId !== undefined ? props.initialStaffId : undefined,
  );
  const [days, setDays] = useState<{ day: string; open: boolean }[]>([]);
  const [day, setDay] = useState<string | null>(null);
  // Slots are kept with the query they answer, so a stale answer never shows for a new day.
  const [slotState, setSlotState] = useState<{ key: string; slots: Slot[]; next: Slot[] } | null>(null);
  const slotKey = `${serviceId}|${staffId}|${day}|${excludeIdKey(props)}`;
  const slots = slotState?.key === slotKey ? slotState.slots : null;
  const next = slotState?.key === slotKey ? slotState.next : [];
  const setSlots = (list: Slot[]) => setSlotState({ key: slotKey, slots: list, next: [] });
  const [hold, setHold] = useState(props.resumeHold ?? null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [done, setDone] = useState(false);
  const [note, setNote] = useState('');
  // Staff fields
  const [client, setClient] = useState({ userId: null as string | null, name: '', email: '', phone: '' });
  const [origin, setOrigin] = useState<'phone' | 'walk_in'>('phone');
  const [force, setForce] = useState(false);
  const [forceAt, setForceAt] = useState('');
  const [picked, setPicked] = useState<Slot | null>(null);

  const excludeId = props.mode === 'reschedule' || props.mode === 'move' ? props.appointmentId : null;
  const isStaff = props.mode === 'staff' || props.mode === 'move';
  const effStaff = staffId === undefined ? null : staffId;

  // Load the open days whenever service or stylist changes.
  useEffect(() => {
    if (!serviceId || staffId === undefined || hold) return;
    let live = true;
    fetchDays(props.slug, serviceId, effStaff, excludeId).then((d) => {
      if (!live) return;
      setDays(d);
      const first = d.find((x) => x.open)?.day ?? d[0]?.day ?? null;
      setDay((cur) => (cur && d.some((x) => x.day === cur) ? cur : first));
    });
    return () => {
      live = false;
    };
  }, [serviceId, staffId, hold, props.slug, effStaff, excludeId]);

  useEffect(() => {
    if (!serviceId || !day || staffId === undefined || hold) return;
    let live = true;
    const key = slotKey;
    fetchSlots(props.slug, serviceId, effStaff, day, excludeId).then((r) => {
      if (live) setSlotState({ key, slots: r.slots, next: r.next });
    });
    return () => {
      live = false;
    };
  }, [serviceId, day, staffId, hold, props.slug, effStaff, excludeId, slotKey]);

  const fmtTime = (iso: string) =>
    new Intl.DateTimeFormat(props.locale, { hour: 'numeric', minute: '2-digit', timeZone: props.tz }).format(new Date(iso));
  const fmtDay = (iso: string) =>
    new Intl.DateTimeFormat(props.locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: props.tz }).format(new Date(iso));
  const dayLabel = (d: string) => {
    const dt = new Date(`${d}T12:00:00Z`);
    return {
      wd: new Intl.DateTimeFormat(props.locale, { weekday: 'short', timeZone: 'UTC' }).format(dt),
      n: new Intl.DateTimeFormat(props.locale, { day: 'numeric', timeZone: 'UTC' }).format(dt),
    };
  };
  const staffName = (id: string) => Object.values(props.staffByService).flat().find((s) => s.id === id)?.name ?? '';

  function refreshSlots() {
    const key = slotKey;
    setSlotState(null);
    if (serviceId && day) fetchSlots(props.slug, serviceId, effStaff, day, excludeId).then((r) => setSlotState({ key, slots: r.slots, next: r.next }));
  }

  function onPick(slot: Slot) {
    setMsg(null);
    if (props.mode === 'staff' || props.mode === 'move') {
      setPicked(slot);
      return;
    }
    startTransition(async () => {
      if (props.mode === 'reschedule') {
        const r = await rescheduleMine(props.slug, props.appointmentId!, slot.start, effStaff);
        if (r.ok) {
          setDone(true);
          setMsg({ kind: 'ok', text: t('book.rescheduled') });
        } else {
          setMsg({ kind: 'bad', text: r.reason === 'window' ? t('mine.tooLate', { h: 24 }) : t('book.clash') });
          refreshSlots();
        }
        return;
      }
      const r = await holdSlot(props.slug, { serviceId: serviceId!, staffId: effStaff, start: slot.start, styleItemId: props.styleItemId });
      if (r.ok) {
        setHold({ id: r.appointmentId, serviceId: serviceId!, staffId: r.staffId, start: slot.start, expiresAt: r.expiresAt! });
      } else {
        setMsg({ kind: 'bad', text: t('book.clash') });
        setSlots(r.next);
      }
    });
  }

  async function submitStaff(when: string | null) {
    setMsg(null);
    if (props.mode === 'move') {
      if (!note.trim()) return setMsg({ kind: 'bad', text: t(props.role === 'manager' ? 'admin.moveNote' : 'common.reason') });
      const r = await staffMove(props.slug, { id: props.appointmentId!, start: when!, staffId: effStaff, note, force });
      if (r.ok) {
        setDone(true);
        setMsg({ kind: 'ok', text: t('common.saved') });
        router.refresh();
      } else {
        setMsg({ kind: 'bad', text: t('staff.clash') });
        refreshSlots();
      }
      return;
    }
    if (!client.name.trim()) return setMsg({ kind: 'bad', text: t('common.name') });
    const c = { userId: client.userId, name: client.name.trim(), email: client.email.trim() || null, phone: client.phone.trim() || null };
    if (when === null) {
      const r = await staffPending(props.slug, { serviceId: serviceId!, staffId: effStaff, preferredDay: day!, origin, client: c, note });
      if (r.ok) setDone(true), setMsg({ kind: 'ok', text: t('status.pending_placement') });
      return;
    }
    const r = await staffCreate(props.slug, { serviceId: serviceId!, staffId: effStaff, start: when, origin, client: c, force, note });
    if (r.ok) {
      setDone(true);
      setMsg({ kind: 'ok', text: t('staff.created') });
    } else {
      setMsg({ kind: 'bad', text: t('staff.clash') });
      refreshSlots();
    }
  }

  // ───────── rendering ─────────

  if (done && msg) {
    return (
      <div className="stack">
        <div className={`alert ${msg.kind}`}>{msg.text}</div>
        {props.mode === 'client' || props.mode === 'reschedule' ? (
          <>
            <Link className="btn primary block" href={`${props.base}/mis-citas`}>
              {t('nav.myAppointments')}
            </Link>
            <p className="muted">{t('book.installHint')}</p>
          </>
        ) : (
          <button className="btn block" onClick={() => location.reload()}>
            {t('nav.newAppointment')}
          </button>
        )}
      </div>
    );
  }

  if (hold) {
    return (
      <HeldStep
        t={t}
        base={props.base}
        signedIn={props.signedIn}
        when={`${fmtDay(hold.start)} · ${fmtTime(hold.start)}`}
        service={props.services.find((s) => s.id === hold.serviceId)}
        staff={staffName(hold.staffId)}
        expiresAt={hold.expiresAt}
        note={note}
        setNote={setNote}
        busy={pending}
        onExpire={() => {
          setHold(null);
          setMsg({ kind: 'bad', text: t('book.expired') });
        }}
        onCancel={() =>
          startTransition(async () => {
            await releaseHeld(props.slug);
            setHold(null);
          })
        }
        onConfirm={() =>
          startTransition(async () => {
            const r = await confirmHeld(props.slug, note || null);
            if (r.ok) {
              setHold(null);
              setDone(true);
              setMsg({ kind: 'ok', text: t('book.confirmed') });
            } else if (r.reason === 'signin') {
              router.push(`${props.base}/entrar?next=reservar`);
            } else {
              setHold(null);
              setMsg({ kind: 'bad', text: t('book.expired') });
            }
          })
        }
      />
    );
  }

  const catServices = props.services.filter((s) => s.cat === cat);

  return (
    <div className="stack">
      {msg ? <div className={`alert ${msg.kind}`}>{msg.text}</div> : null}

      {/* 1. Service (hidden when moving an existing appointment) */}
      {props.mode !== 'reschedule' && props.mode !== 'move' ? (
        <section>
          <h2>{t('book.service')}</h2>
          <div className="tabs" role="tablist">
            {props.categories.map((c) => (
              <button key={c.code} role="tab" aria-selected={cat === c.code} onClick={() => setCat(c.code)}>
                {c.label}
              </button>
            ))}
          </div>
          <ul className="list">
            {catServices.map((s) => (
              <li key={s.id}>
                <label className="check">
                  <input
                    type="radio"
                    name="service"
                    checked={serviceId === s.id}
                    onChange={() => {
                      setServiceId(s.id);
                      setStaffId(isStaff && props.role === 'stylist' ? (props.initialStaffId ?? null) : props.allowAny || isStaff ? null : undefined);
                      setDays([]);
                      setDay(null);
                      setPicked(null);
                    }}
                  />
                  <span className="grow">{s.name}</span>
                  <small>
                    {s.duration} {t('common.min')} · {s.price ?? t('common.priceTbc')}
                  </small>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ) : service ? (
        <p>
          <b>{service.name}</b> · {service.duration} {t('common.min')}
        </p>
      ) : null}

      {/* 2. Stylist */}
      {serviceId && !(isStaff && props.role === 'stylist') ? (
        <section>
          <h2>{t('book.stylist')}</h2>
          <div className="tabs">
            {props.allowAny || isStaff ? (
              <button aria-selected={staffId === null} onClick={() => setStaffId(null)}>
                {t('common.anyone')}
              </button>
            ) : null}
            {staffOptions.map((s) => (
              <button key={s.id} aria-selected={staffId === s.id} onClick={() => setStaffId(s.id)}>
                {s.name}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* 3. Day */}
      {serviceId && staffId !== undefined ? (
        <section>
          <h2>{t('book.date')}</h2>
          <div className="days">
            {days.map((d) => {
              const l = dayLabel(d.day);
              return (
                <button key={d.day} aria-pressed={day === d.day} disabled={!d.open && !isStaff} onClick={() => setDay(d.day)}>
                  {l.wd}
                  <br />
                  <b>{l.n}</b>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 4. Time */}
      {day && staffId !== undefined ? (
        <section>
          <h2>{t('book.time')}</h2>
          {slots === null ? (
            <p className="muted">…</p>
          ) : slots.length ? (
            <div className="slots">
              {slots.map((s) => (
                <button key={`${s.start}${s.staffId}`} disabled={pending} onClick={() => onPick(s)} aria-pressed={picked?.start === s.start}>
                  {fmtTime(s.start)}
                  {isStaff && !effStaff ? <small style={{ display: 'block' }}>{staffName(s.staffId)}</small> : null}
                </button>
              ))}
            </div>
          ) : (
            <>
              <p className="muted">{t('book.noSlots')}</p>
              {next.length ? (
                <>
                  <h3>{t('book.nextSlots')}</h3>
                  <div className="slots">
                    {next.map((s) => (
                      <button key={s.start} disabled={pending} onClick={() => onPick(s)}>
                        {fmtDay(s.start)}
                        <br />
                        {fmtTime(s.start)}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      {/* Staff: client details, origin, force, pending placement */}
      {isStaff && serviceId && day ? (
        <section className="card">
          {props.mode === 'staff' ? (
            <>
              <h3>{t('staff.client')}</h3>
              <ClientPicker slug={props.slug} t={t} value={client} onChange={setClient} />
              <label>{t('staff.origin')}</label>
              <div className="tabs">
                {(['phone', 'walk_in'] as const).map((o) => (
                  <button key={o} aria-selected={origin === o} onClick={() => setOrigin(o)}>
                    {t(`origin.${o}`)}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <label>{props.mode === 'move' ? (props.role === 'manager' ? t('admin.moveNote') : t('common.reason')) : t('staff.internalNote')}</label>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          <label className="check">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> {t('staff.force')}
          </label>
          {force ? (
            <>
              <p className="muted">{t('staff.forceWarn')}</p>
              <input type="time" value={forceAt} onChange={(e) => setForceAt(e.target.value)} step={300} />
            </>
          ) : null}
          <div className="row" style={{ marginTop: 10 }}>
            <button
              className="btn primary grow"
              disabled={pending || (!picked && !(force && forceAt))}
              onClick={() =>
                startTransition(() =>
                  submitStaff(force && forceAt ? zonedIso(day!, forceAt, props.tz) : picked!.start),
                )
              }
            >
              {t('book.confirm')} {picked && !(force && forceAt) ? `· ${fmtTime(picked.start)}` : force && forceAt ? `· ${forceAt}` : ''}
            </button>
          </div>
          {props.mode === 'staff' && slots && !slots.length ? (
            <button className="btn block" style={{ marginTop: 8 }} disabled={pending} onClick={() => startTransition(() => submitStaff(null))}>
              {t('staff.savePending')}
            </button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

const excludeIdKey = (p: { mode: Mode; appointmentId?: string | null }) => (p.mode === 'reschedule' || p.mode === 'move' ? p.appointmentId : '');

/** "2026-12-22" + "18:30" in the salon zone → ISO instant. */
function zonedIso(day: string, hhmm: string, tz: string) {
  const guess = new Date(`${day}T${hhmm}:00Z`).getTime();
  // Offset of tz at that moment: format the guess in tz and compare.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(guess));
  const g = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
  return new Date(guess - (asUtc - guess)).toISOString();
}

function HeldStep(p: {
  t: (k: Key, v?: Record<string, string | number>) => string;
  base: string;
  signedIn: boolean;
  when: string;
  service?: WizardService;
  staff: string;
  expiresAt: string;
  note: string;
  setNote: (v: string) => void;
  busy: boolean;
  onExpire: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = p;
  const [left, setLeft] = useState(() => new Date(p.expiresAt).getTime() - Date.now());
  useEffect(() => {
    const i = setInterval(() => setLeft(new Date(p.expiresAt).getTime() - Date.now()), 1000);
    return () => clearInterval(i);
  }, [p.expiresAt]);
  const { onExpire } = p;
  useEffect(() => {
    if (left <= 0) onExpire();
  }, [left, onExpire]);
  const mm = Math.max(0, Math.floor(left / 60000));
  const ss = Math.max(0, Math.floor((left % 60000) / 1000));
  return (
    <div className="stack">
      <div className="alert">
        <b>{t('book.held')}</b>
        <br />
        {t('book.expiresIn')} {mm}:{String(ss).padStart(2, '0')}
      </div>
      <div className="card">
        <p>
          <b>{p.service?.name}</b>
        </p>
        <p>{p.when}</p>
        <p className="muted">
          {p.staff} · {p.service?.duration} {t('common.min')} · {p.service?.price ?? t('common.priceTbc')}
        </p>
      </div>
      <label>{t('book.noteForSalon')}</label>
      <textarea rows={2} maxLength={500} value={p.note} onChange={(e) => p.setNote(e.target.value)} />
      {p.signedIn ? (
        <button className="btn primary block" disabled={p.busy} onClick={p.onConfirm}>
          {t('book.confirm')}
        </button>
      ) : (
        <>
          <p className="muted">{t('book.signInToConfirm')}</p>
          <Link className="btn primary block" href={`${p.base}/entrar?next=reservar`}>
            {t('nav.signIn')}
          </Link>
        </>
      )}
      <button className="btn block" disabled={p.busy} onClick={p.onCancel}>
        {t('common.cancel')}
      </button>
    </div>
  );
}

function ClientPicker(p: {
  slug: string;
  t: (k: Key) => string;
  value: { userId: string | null; name: string; email: string; phone: string };
  onChange: (v: { userId: string | null; name: string; email: string; phone: string }) => void;
}) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; name: string; email: string | null; phone: string | null }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    const h = setTimeout(() => searchClients(p.slug, q).then(setFound), 250);
    return () => clearTimeout(h);
  }, [q, p.slug]);
  const shown = q.trim().length < 2 ? [] : found;
  const v = p.value;
  const set = useMemo(() => (patch: Partial<typeof v>) => p.onChange({ ...v, ...patch }), [p, v]);
  return (
    <div>
      <input placeholder={p.t('staff.findClient')} value={q} onChange={(e) => setQ(e.target.value)} />
      {shown.length ? (
        <ul className="list">
          {shown.map((c) => (
            <li key={c.id}>
              <button
                className="btn small"
                onClick={() => {
                  p.onChange({ userId: c.id, name: c.name, email: c.email ?? '', phone: c.phone ?? '' });
                  setQ('');
                  setFound([]);
                }}
              >
                {c.name || c.email} {c.phone ? `· ${c.phone}` : ''}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid2">
        <div>
          <label>{p.t('common.name')}</label>
          <input value={v.name} onChange={(e) => set({ name: e.target.value, userId: null })} />
        </div>
        <div>
          <label>{p.t('common.phone')}</label>
          <input value={v.phone} inputMode="tel" onChange={(e) => set({ phone: e.target.value })} />
        </div>
      </div>
      <label>{p.t('common.email')}</label>
      <input value={v.email} inputMode="email" onChange={(e) => set({ email: e.target.value, userId: null })} />
    </div>
  );
}
