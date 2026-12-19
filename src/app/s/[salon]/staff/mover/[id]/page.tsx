import { notFound } from 'next/navigation';
import { BookingWizard } from '@/components/BookingWizard';
import { requireRole } from '@/lib/server/context';
import { first } from '@/lib/server/db';
import { wizardData } from '@/lib/server/wizard';

export default async function StaffMove({ params }: PageProps<'/s/[salon]/staff/mover/[id]'>) {
  const { salon, id } = await params;
  const ctx = await requireRole(salon, 'stylist');
  const a = await first<{ service_id: string; staff_id: string | null }>(
    `select service_id, staff_id from appointments where id = ? and salon_id = ? and (staff_id = ? or staff_id is null)`,
    id, ctx.salon.id, ctx.staffId,
  );
  if (!a) notFound();
  const data = await wizardData(ctx, { all: true });
  return (
    <>
      <h1>{ctx.t('staff.move')}</h1>
      <BookingWizard
        slug={salon} base={ctx.base} locale={ctx.locale} tz={ctx.salon.timezone} mode="move" {...data}
        allowAny={false} signedIn initialServiceId={a.service_id} initialStaffId={ctx.staffId} appointmentId={id} role="stylist"
      />
    </>
  );
}
