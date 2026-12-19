import { BookingWizard } from '@/components/BookingWizard';
import { salonContext } from '@/lib/server/context';
import { wizardData } from '@/lib/server/wizard';
import { currentHold } from '../../actions';
import { first } from '@/lib/server/db';

export default async function Book({ params, searchParams }: PageProps<'/s/[salon]/reservar'>) {
  const { salon: slug } = await params;
  const sp = await searchParams;
  const ctx = await salonContext(slug);
  const { salon, settings, base, t, locale, user } = ctx;
  const data = await wizardData(ctx);
  const resumeHold = await currentHold(slug);
  const rescheduleId = typeof sp.reschedule === 'string' ? sp.reschedule : null;

  // Rescheduling: only the client's own confirmed appointment.
  let reschedule: { id: string; service_id: string; staff_id: string } | null = null;
  if (rescheduleId && user) {
    reschedule = await first(
      `select id, service_id, staff_id from appointments where id = ? and salon_id = ? and client_user_id = ? and status = 'confirmed'`,
      rescheduleId, salon.id, user.id,
    );
  }
  return (
    <>
      <h1>{reschedule ? t('book.reschedulingTitle') : t('nav.book')}</h1>
      <BookingWizard
        slug={slug}
        base={base}
        locale={locale}
        tz={salon.timezone}
        mode={reschedule ? 'reschedule' : 'client'}
        {...data}
        allowAny={settings.allow_any_staff}
        signedIn={!!user}
        initialServiceId={reschedule?.service_id ?? (typeof sp.service === 'string' ? sp.service : null)}
        initialStaffId={reschedule ? reschedule.staff_id : undefined}
        appointmentId={reschedule?.id ?? null}
        styleItemId={typeof sp.style === 'string' ? sp.style : null}
        resumeHold={reschedule ? null : resumeHold}
      />
    </>
  );
}
