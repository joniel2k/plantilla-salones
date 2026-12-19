import { requireRole } from '@/lib/server/context';
import { AppointmentPanel } from '@/components/AppointmentPanel';

export default async function AdminAppt({ params, searchParams }: PageProps<'/s/[salon]/admin/cita/[id]'>) {
  const { salon, id } = await params;
  const { error } = await searchParams;
  const ctx = await requireRole(salon, 'manager');
  return <AppointmentPanel ctx={ctx} id={id} shell="admin" error={typeof error === 'string' ? error : undefined} />;
}
