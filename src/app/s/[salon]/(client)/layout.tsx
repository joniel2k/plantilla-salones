import { Shell } from '@/components/Shell';
import { salonContext } from '@/lib/server/context';

/** Public and client shell. Never shows staff or admin links, not even hidden. */
export default async function ClientLayout({ children, params }: LayoutProps<'/s/[salon]'>) {
  const { salon } = await params;
  const ctx = await salonContext(salon);
  const { base, t } = ctx;
  return (
    <Shell
      ctx={ctx}
      nav={[
        { href: `${base}/`, label: t('nav.home') },
        { href: `${base}/servicios`, label: t('nav.services') },
        { href: `${base}/reservar`, label: t('nav.book') },
        { href: `${base}/mis-citas`, label: t('nav.myAppointments') },
        { href: `${base}/perfil`, label: t('nav.profile') },
      ]}
    >
      {children}
    </Shell>
  );
}
