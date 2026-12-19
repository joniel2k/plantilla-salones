import 'server-only';
import { all } from './db';
import type { SalonCtx } from './context';
import { formatPrice, getCategories, getSegments, getServices, serviceDuration, t10n } from './salon';
import type { WizardService, WizardStaff } from '@/components/BookingWizard';

/** Everything the booking wizard needs, in the visitor's language. */
export async function wizardData(ctx: SalonCtx, opts: { all?: boolean } = {}) {
  const { salon, locale, t } = ctx;
  const [cats, services] = await Promise.all([getCategories(salon.id), getServices(salon.id, { all: opts.all })]);
  const segs = await getSegments(services.map((s) => s.id));
  const catCode = new Map(cats.map((c) => [c.id, c.code]));
  const list: WizardService[] = services.map((s) => ({
    id: s.id,
    cat: catCode.get(s.category_id) ?? 'hair',
    name: t10n(s.names, locale),
    price: formatPrice(s, locale, salon.currency),
    duration: serviceDuration(segs.filter((g) => g.service_id === s.id)),
  }));
  const rows = await all<{ service_id: string; id: string; display_name: string }>(
    `select ss.service_id, st.id, st.display_name from staff_services ss join staff st on st.id = ss.staff_id
     where st.salon_id = ? and st.active = 1 ${opts.all ? '' : 'and st.visible = 1'} order by st.display_name`,
    salon.id,
  );
  const staffByService: Record<string, WizardStaff[]> = {};
  for (const r of rows) (staffByService[r.service_id] ??= []).push({ id: r.id, name: r.display_name });
  const categories = cats
    .filter((c) => c.visible && list.some((s) => s.cat === c.code))
    .map((c) => ({ code: c.code, label: t10n(c.names, locale, t(`cat.${c.code}`)) }));
  return { services: list, categories, staffByService };
}
