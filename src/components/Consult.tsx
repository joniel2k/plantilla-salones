'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { translate, type Key } from '@/i18n/dict';
import { acceptConsent } from '@/app/s/[salon]/actions';

export type Style = {
  id: string; cat: string; name: string; image: string; serviceId: string | null;
  price: string | null; duration: number | null; suitedFor: string; maintenanceWeeks: number | null; note: string;
};

const CONSENT_VERSION = '2026-12-v1';

/**
 * Visual consult: the client's photo stays in this browser (object URL), is never uploaded
 * and is dropped when the page closes. Only the consent (date + text version) is stored.
 */
export function Consult({ slug, base, locale, styles, categories }: {
  slug: string; base: string; locale: 'en' | 'es'; styles: Style[]; categories: { code: string; label: string }[];
}) {
  const t = (k: Key) => translate(locale, k);
  const [accepted, setAccepted] = useState(false);
  const [checked, setChecked] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [cat, setCat] = useState(categories[0]?.code ?? 'hair');
  const [style, setStyle] = useState<Style | null>(null);
  const [split, setSplit] = useState(50);

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);

  if (!accepted) {
    return (
      <div className="card stack">
        <h2>{t('consult.consentTitle')}</h2>
        <p>{t('consult.consent1')}</p>
        <p>{t('consult.consent2')}</p>
        <p>{t('consult.consent3')}</p>
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> {t('consult.accept')}
        </label>
        <button className="btn primary" disabled={!checked} onClick={async () => { await acceptConsent(slug, CONSENT_VERSION); setAccepted(true); }}>
          {t('consult.start')}
        </button>
      </div>
    );
  }

  return (
    <div className="stack">
      <label className="btn block">
        {t('consult.pickPhoto')}
        <input type="file" accept="image/*" capture="user" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) setPhoto(URL.createObjectURL(f));
        }} />
      </label>
      <div className="tabs">
        {categories.map((c) => (
          <button key={c.code} aria-selected={cat === c.code} onClick={() => setCat(c.code)}>{c.label}</button>
        ))}
      </div>
      <div className="row" style={{ overflowX: 'auto', flexWrap: 'nowrap' }}>
        {styles.filter((s) => s.cat === cat).map((s) => (
          <button key={s.id} className="btn small" aria-pressed={style?.id === s.id} onClick={() => setStyle(s)} style={{ flex: '0 0 auto' }}>
            {s.name}
          </button>
        ))}
      </div>
      {photo || style ? (
        <div className="compare">
          {photo ? <img src={photo} alt="" /> : <div className="placeholder" style={{ position: 'absolute', inset: 0 }}>[ your photo ]</div>}
          {style ? <img src={style.image} alt={style.name} style={{ clipPath: `inset(0 0 0 ${split}%)` }} /> : null}
        </div>
      ) : null}
      {photo && style ? <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} /> : null}
      {style ? (
        <div className="card">
          <h3>{style.name}</h3>
          <h3>{t('consult.tech')}</h3>
          <ul>
            {style.price ? <li>{style.price}</li> : null}
            {style.duration ? <li>{style.duration} {t('common.min')}</li> : null}
            {style.suitedFor ? <li>{t('admin.suitedFor')}: {style.suitedFor}</li> : null}
            {style.maintenanceWeeks ? <li>{t('admin.maintenance')}: {style.maintenanceWeeks}</li> : null}
            {style.note ? <li>{style.note}</li> : null}
          </ul>
          {style.serviceId ? (
            <Link className="btn primary block" href={`${base}/reservar?service=${style.serviceId}&style=${style.id}`}>
              {t('consult.bookStyle')}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
