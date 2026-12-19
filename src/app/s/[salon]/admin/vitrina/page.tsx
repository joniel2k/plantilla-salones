import { requireRole } from '@/lib/server/context';
import { saveShowcase } from '../../manage-actions';

export default async function Showcase({ params }: PageProps<'/s/[salon]/admin/vitrina'>) {
  const { salon: slug } = await params;
  const { salon, settings, t } = await requireRole(slug, 'manager');
  const sc = settings.showcase;
  const tx = sc.texts ?? {};
  const blocks = ['hero', 'categories', 'staff', 'hours', 'contact'];
  return (
    <form action={saveShowcase} className="stack">
      <input type="hidden" name="slug" value={slug} />
      <h1>{t('admin.showcase')}</h1>
      <h2>{t('admin.brand')}</h2>
      <label>{t('admin.salonName')}</label>
      <input name="name" defaultValue={salon.name} required />
      <label>{t('admin.logoUrl')}</label>
      <input name="logoUrl" defaultValue={salon.brand.logoUrl ?? ''} />
      <label>{t('admin.primary')}</label>
      <input type="color" name="primary" defaultValue={salon.brand.primary ?? '#222222'} />
      <label>{t('admin.defaultLocale')}</label>
      <select name="default_locale" defaultValue={salon.default_locale}>
        <option value="en">English</option>
        <option value="es">Español</option>
      </select>
      <label className="check"><input type="checkbox" name="loc_en" defaultChecked={salon.locales.includes('en')} /> English</label>
      <label className="check"><input type="checkbox" name="loc_es" defaultChecked={salon.locales.includes('es')} /> Español</label>
      <label>{t('admin.timezone')}</label>
      <input name="timezone" defaultValue={salon.timezone} />
      <h2>{t('admin.contact')}</h2>
      <input name="phone" placeholder={t('common.phone')} defaultValue={salon.contact.phone ?? ''} />
      <input name="email" placeholder={t('common.email')} defaultValue={salon.contact.email ?? ''} />
      <input name="address" placeholder={t('admin.address')} defaultValue={salon.contact.address ?? ''} />
      <h2>{t('admin.blocks')}</h2>
      {blocks.map((b) => (
        <label key={b} className="check"><input type="checkbox" name={`block_${b}`} defaultChecked={sc.blocks.includes(b)} /> {b}</label>
      ))}
      <div className="grid2">
        <div><label>{t('admin.heroTitle')} (EN)</label><input name="heroTitle_en" defaultValue={tx.heroTitle?.en ?? ''} /></div>
        <div><label>{t('admin.heroTitle')} (ES)</label><input name="heroTitle_es" defaultValue={tx.heroTitle?.es ?? ''} /></div>
        <div><label>{t('admin.heroText')} (EN)</label><textarea name="heroText_en" rows={2} defaultValue={tx.heroText?.en ?? ''} /></div>
        <div><label>{t('admin.heroText')} (ES)</label><textarea name="heroText_es" rows={2} defaultValue={tx.heroText?.es ?? ''} /></div>
      </div>
      <button className="btn primary block">{t('common.save')}</button>
    </form>
  );
}
