import { redirect } from 'next/navigation';
import { Consult, type Style } from '@/components/Consult';
import { salonContext } from '@/lib/server/context';
import { all, bool } from '@/lib/server/db';
import { wizardData } from '@/lib/server/wizard';
import { t10n, type L10n } from '@/lib/server/salon';

export default async function ConsultPage({ params }: PageProps<'/s/[salon]/consulta'>) {
  const { salon: slug } = await params;
  const ctx = await salonContext(slug);
  const { salon, settings, user, base, t, locale } = ctx;
  if (!settings.visual_consult) return <p className="alert">{t('consult.off')}</p>;
  if (!user) redirect(`${base}/entrar?next=consulta`);
  const { services, categories } = await wizardData(ctx);
  const rows = await all<{ id: string; category_code: string; image_url: string; names: string; service_ids: string; tech: string; visible: number }>(
    `select * from style_catalog_items where salon_id = ? and visible = 1 order by created_at desc`, salon.id,
  );
  const styles: Style[] = rows.filter((r) => bool(r.visible)).map((r) => {
    const ids = JSON.parse(r.service_ids) as string[];
    const svc = services.find((s) => ids.includes(s.id)) ?? null;
    const tech = JSON.parse(r.tech) as { suitedFor?: L10n; maintenanceWeeks?: number; note?: L10n };
    return {
      id: r.id, cat: r.category_code, name: t10n(JSON.parse(r.names) as L10n, locale), image: r.image_url,
      serviceId: svc?.id ?? null, price: svc?.price ?? null, duration: svc?.duration ?? null,
      suitedFor: t10n(tech.suitedFor, locale), maintenanceWeeks: tech.maintenanceWeeks ?? null, note: t10n(tech.note, locale),
    };
  });
  return (
    <>
      <h1>{t('consult.title')}</h1>
      <Consult slug={slug} base={base} locale={locale} styles={styles} categories={categories} />
    </>
  );
}
