import { redirect } from 'next/navigation';
import { salonContext } from '@/lib/server/context';
import { envVar } from '@/lib/server/db';
import { PushToggle } from '@/components/PushToggle';
import { ConfirmButton } from '@/components/ConfirmButton';
import { deleteAccount, saveProfile } from '../../actions';

export default async function Profile({ params }: PageProps<'/s/[salon]/perfil'>) {
  const { salon: slug } = await params;
  const { user, base, t, locale } = await salonContext(slug);
  if (!user) redirect(`${base}/entrar?next=perfil`);
  const vapidKey = (await envVar('NEXT_PUBLIC_VAPID_PUBLIC_KEY')) ?? null;
  return (
    <>
      <h1>{t('profile.title')}</h1>
      <form action={saveProfile} className="card">
        <label>{t('common.email')}</label>
        <input value={user.email ?? ''} readOnly />
        <label>{t('common.name')}</label>
        <input name="name" defaultValue={user.name} maxLength={80} />
        <label>{t('common.phone')}</label>
        <input name="phone" defaultValue={user.phone ?? ''} inputMode="tel" maxLength={30} />
        <label>{t('profile.language')}</label>
        <select name="locale" defaultValue={user.locale ?? locale}>
          <option value="en">English</option>
          <option value="es">Español</option>
        </select>
        <button className="btn primary" style={{ marginTop: 10 }}>
          {t('common.save')}
        </button>
      </form>
      <section className="card">
        <h2>{t('profile.notifications')}</h2>
        <PushToggle locale={locale} vapidKey={vapidKey} />
      </section>
      <form action={deleteAccount}>
        <input type="hidden" name="slug" value={slug} />
        <ConfirmButton className="btn danger block" message={t('profile.deleteConfirm')}>
          {t('profile.deleteAccount')}
        </ConfirmButton>
      </form>
    </>
  );
}
