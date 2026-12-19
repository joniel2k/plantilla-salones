import { getSalonBySlug } from '@/lib/server/salon';

/** Per-salon PWA manifest, so each salon installs as its own app. */
export async function GET(req: Request, ctx: RouteContext<'/s/[salon]/manifest.webmanifest'>) {
  const { salon: slug } = await ctx.params;
  const s = await getSalonBySlug(slug);
  if (!s) return new Response('Not found', { status: 404 });
  const base = req.headers.get('x-salon-base') ?? `/s/${slug}`;
  return Response.json(
    {
      name: s.name,
      short_name: s.name.slice(0, 12),
      start_url: `${base}/`,
      scope: `${base}/`,
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: s.brand.primary ?? '#222222',
      icons: [
        { src: s.brand.logoUrl ?? '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    },
    { headers: { 'content-type': 'application/manifest+json' } },
  );
}
