import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/server/context';
import { first } from '@/lib/server/db';
import { AppointmentPanel } from '@/components/AppointmentPanel';

export default async function StaffAppt({ params, searchParams }: PageProps<'/s/[salon]/staff/cita/[id]'>) {
  const { salon, id } = await params;
  const { error } = await searchParams;
  const ctx = await requireRole(salon, 'stylist');
  // A stylist only opens their own appointments.
  if (!ctx.roles.includes('manager') && !(await first(`select 1 from appointments where id = ? and staff_id = ?`, id, ctx.staffId))) notFound();
  return <AppointmentPanel ctx={ctx} id={id} shell="staff" error={typeof error === 'string' ? error : undefined} />;
}
