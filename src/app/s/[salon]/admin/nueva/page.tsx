import { BookingWizard } from '@/components/BookingWizard';
import { requireRole } from '@/lib/server/context';
import { wizardData } from '@/lib/server/wizard';

export default async function AdminNew({ params }: PageProps<'/s/[salon]/admin/nueva'>) {
  const { salon } = await params;
  const ctx = await requireRole(salon, 'manager');
  const data = await wizardData(ctx, { all: true });
  return (
    <>
      <h1>{ctx.t('nav.newAppointment')}</h1>
      <BookingWizard slug={salon} base={ctx.base} locale={ctx.locale} tz={ctx.salon.timezone} mode="staff" {...data} allowAny signedIn role="manager" />
    </>
  );
}
