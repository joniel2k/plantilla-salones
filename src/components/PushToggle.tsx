'use client';
import { useEffect, useState } from 'react';
import { translate } from '@/i18n/dict';
import { savePushSubscription } from '@/app/s/[salon]/actions';

const b64ToBytes = (b64: string) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/** Asks for permission and registers this device for PWA notifications. */
export function PushToggle({ locale, vapidKey }: { locale: 'en' | 'es'; vapidKey: string | null }) {
  const t = (k: Parameters<typeof translate>[1]) => translate(locale, k);
  const [state, setState] = useState<'unknown' | 'on' | 'off' | 'unsupported'>('unknown');
  useEffect(() => {
    const supported = !!vapidKey && 'serviceWorker' in navigator && 'PushManager' in window;
    Promise.resolve()
      .then(() => (supported ? navigator.serviceWorker.ready : Promise.reject(new Error('unsupported'))))
      .then((r) => r.pushManager.getSubscription())
      .then((s) => setState(s ? 'on' : 'off'))
      .catch(() => setState('unsupported'));
  }, [vapidKey]);

  async function enable() {
    const reg = await navigator.serviceWorker.ready;
    if ((await Notification.requestPermission()) !== 'granted') return;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidKey!) });
    const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
    if (await savePushSubscription(json)) setState('on');
  }

  if (state === 'unsupported') return <p className="muted">{t('profile.notifUnsupported')}</p>;
  if (state === 'on') return <p className="muted">{t('profile.notifOn')}</p>;
  return (
    <div>
      <p className="muted">{t('profile.notifOff')}</p>
      <button className="btn" onClick={enable} disabled={state === 'unknown'}>
        {t('book.enableNotifications')}
      </button>
    </div>
  );
}
