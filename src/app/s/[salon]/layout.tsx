import type { Metadata } from 'next';
import { salonContext } from '@/lib/server/context';

export async function generateMetadata({ params }: LayoutProps<'/s/[salon]'>): Promise<Metadata> {
  const { salon } = await params;
  const { salon: s, base } = await salonContext(salon);
  return {
    title: s.name,
    manifest: `${base}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: s.name, statusBarStyle: 'default' },
  };
}

export default async function SalonLayout({ children, params }: LayoutProps<'/s/[salon]'>) {
  const { salon } = await params;
  const { salon: s } = await salonContext(salon);
  return (
    <div style={{ ['--brand' as string]: s.brand.primary ?? '#222' }}>
      {children}
      <script
        dangerouslySetInnerHTML={{
          __html: `if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js').catch(()=>{})}`,
        }}
      />
    </div>
  );
}
