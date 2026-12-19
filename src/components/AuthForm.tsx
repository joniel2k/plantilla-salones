'use client';
import { useActionState } from 'react';
import { translate, type Key } from '@/i18n/dict';
import { authAction, type AuthState } from '@/app/s/[salon]/actions';

export function AuthForm({ slug, locale, next }: { slug: string; locale: 'en' | 'es'; next: string }) {
  const t = (k: Key) => translate(locale, k);
  const [state, action, pending] = useActionState<AuthState, FormData>(authAction, { step: 'email' });
  return (
    <form action={action} className="stack">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="next" value={next} />
      {state.error ? <div className="alert bad">{t(state.error as Key)}</div> : null}
      <label htmlFor="email">{t('auth.email')}</label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete="email"
        required
        defaultValue={state.email}
        readOnly={state.step === 'code'}
      />
      {state.step === 'code' ? (
        <>
          <p className="muted">{t('auth.codeSent')}</p>
          {state.devCode ? (
            <div className="alert">
              {t('auth.devCode')}: <b>{state.devCode}</b>
            </div>
          ) : null}
          <label htmlFor="code">{t('auth.code')}</label>
          <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus />
          <button className="btn primary block" disabled={pending}>
            {t('auth.verify')}
          </button>
        </>
      ) : (
        <button className="btn primary block" disabled={pending}>
          {t('auth.sendCode')}
        </button>
      )}
    </form>
  );
}
