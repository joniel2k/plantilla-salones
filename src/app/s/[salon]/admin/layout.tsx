import { Shell } from '@/components/Shell';
import { requireRole } from '@/lib/server/context';

/** Manager shell. Guarded on the server: only managers get in. */
export default async function AdminLayout({ children, params }: LayoutProps<'/s/[salon]/admin'>) {
  const { salon } = await params;
  const ctx = await requireRole(salon, 'manager');
  const { base, t } = ctx;
  return (
    <Shell
      ctx={ctx}
      roleLabel={t('nav.panel')}
      switchTo={ctx.staffId ? { href: `${base}/staff/hoy`, label: t('nav.viewAsStylist') } : undefined}
      nav={[
        { href: `${base}/admin/panel`, label: t('nav.panel') },
        { href: `${base}/admin/agenda`, label: t('nav.agenda') },
        { href: `${base}/admin/catalogo`, label: t('nav.catalog') },
        { href: `${base}/admin/personal`, label: t('nav.staff') },
        { href: `${base}/admin/mas`, label: t('nav.more') },
      ]}
    >
      {children}
    </Shell>
  );
}
