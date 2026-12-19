import Link from 'next/link';
import { requireRole } from '@/lib/server/context';

export default async function More({ params }: PageProps<'/s/[salon]/admin/mas'>) {
  const { salon } = await params;
  const { base, t } = await requireRole(salon, 'manager');
  const links: [string, string][] = [
    ['nueva', t('nav.newAppointment')],
    ['espacios', t('admin.spaces')],
    ['reglas', t('admin.rules')],
    ['vitrina', t('admin.showcase')],
    ['reportes', t('admin.reports')],
    ['consulta', t('admin.visual')],
  ];
  return (
    <>
      <h1>{t('nav.more')}</h1>
      <ul className="list">
        {links.map(([p, l]) => (
          <li key={p}><Link href={`${base}/admin/${p}`}>{l}</Link></li>
        ))}
      </ul>
    </>
  );
}
