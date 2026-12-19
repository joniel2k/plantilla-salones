import { Shell } from '@/components/Shell';
import { requireRole } from '@/lib/server/context';

/** Stylist shell. Guarded on the server: only stylists (and managers) get in. */
export default async function StaffLayout({ children, params }: LayoutProps<'/s/[salon]/staff'>) {
  const { salon } = await params;
  const ctx = await requireRole(salon, 'stylist');
  const { base, t, roles } = ctx;
  return (
    <Shell
      ctx={ctx}
      roleLabel={t('book.stylist')}
      switchTo={roles.includes('manager') ? { href: `${base}/admin/panel`, label: t('nav.viewAsManager') } : undefined}
      nav={[
        { href: `${base}/staff/hoy`, label: t('nav.today') },
        { href: `${base}/staff/agenda`, label: t('nav.agenda') },
        { href: `${base}/staff/nueva`, label: t('nav.newAppointment') },
        { href: `${base}/staff/perfil`, label: t('nav.profile') },
      ]}
    >
      {children}
    </Shell>
  );
}
