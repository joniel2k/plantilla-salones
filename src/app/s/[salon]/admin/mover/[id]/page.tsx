import { notFound } from 'next/navigation';
import { BookingWizard } from '@/components/BookingWizard';
import { requireRole } from '@/lib/server/context';
import { first } from '@/lib/server/db';
import { wizardData } from '@/lib/server/wizard';

/** Move any appointment or place a pending one. A visible note for the client is required. */
export default async function AdminMove({ params }: PageProps<'/s/[salon]/admin/mover/[id]'>) {
  const { salon, id } = await params;
  const ctx = await requireRole(salon, 'manager');
  const a = await first<{ service_id: string; staff_id: string | null }>(`select service_id, staff_id from appointments where id = ? and salon_id = ?`, id, ctx.salon.id);
  if (!a) notFound();
  const data = await wizardData(ctx, { all: true });
  return (
    <>
      <h1>{ctx.t('staff.move')}</h1>
      <BookingWizard
        slug={salon} base={ctx.base} locale={ctx.locale} tz={ctx.salon.timezone} mode="move" {...data}
        allowAny signedIn initialServiceId={a.service_id} initialStaffId={a.staff_id} appointmentId={id} role="manager"
      />
    </>
  );
}
