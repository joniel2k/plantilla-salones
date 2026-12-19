import { BookingWizard } from '@/components/BookingWizard';
import { requireRole } from '@/lib/server/context';
import { wizardData } from '@/lib/server/wizard';

/** Phone or walk-in booking: same engine and same rule as the web. */
export default async function NewStaffBooking({ params }: PageProps<'/s/[salon]/staff/nueva'>) {
  const { salon } = await params;
  const ctx = await requireRole(salon, 'stylist');
  const data = await wizardData(ctx, { all: true });
  const own = ctx.staffId;
  // A stylist books on their own agenda: only the services they do.
  const services = own ? data.services.filter((s) => data.staffByService[s.id]?.some((x) => x.id === own)) : [];
  return (
    <>
      <h1>{ctx.t('nav.newAppointment')}</h1>
      <BookingWizard
        slug={salon} base={ctx.base} locale={ctx.locale} tz={ctx.salon.timezone} mode="staff" {...data} services={services}
        categories={data.categories.filter((c) => services.some((s) => s.cat === c.code))}
        allowAny={false} signedIn initialStaffId={own} role="stylist"
      />
    </>
  );
}
