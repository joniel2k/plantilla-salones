import { NextResponse, type NextRequest } from 'next/server';
import { slugForDomain } from '@/lib/server/domain';

/**
 * Resolves the salon from the host:
 *  - <slug>.<ROOT_DOMAIN>     → /s/<slug>/...
 *  - a salon's custom domain  → /s/<slug>/...
 *  - anything else            → the path as is (/s/<slug>/... works everywhere)
 * The page reads x-salon-base to build its links.
 */
const domainCache = new Map<string, { slug: string | null; at: number }>();

async function slugForHost(host: string) {
  const root = process.env.ROOT_DOMAIN?.toLowerCase();
  if (root && host.endsWith(`.${root}`)) {
    const sub = host.slice(0, -root.length - 1);
    return sub && sub !== 'www' && !sub.includes('.') ? sub : null;
  }
  if (!root || host === root || host === `www.${root}` || host.startsWith('localhost') || host.endsWith('.vercel.app')) return null;
  const hit = domainCache.get(host);
  if (hit && Date.now() - hit.at < 60_000) return hit.slug;
  const s = await slugForDomain(host).catch(() => null);
  domainCache.set(host, { slug: s, at: Date.now() });
  return s;
}

export async function proxy(req: NextRequest) {
  const host = (req.headers.get('host') ?? '').toLowerCase().split(':')[0];
  const { pathname } = req.nextUrl;
  const slug = await slugForHost(host);
  const headers = new Headers(req.headers);

  if (slug && !pathname.startsWith('/s/') && !pathname.startsWith('/api/') && !pathname.startsWith('/media/')) {
    headers.set('x-salon-base', '');
    const url = req.nextUrl.clone();
    url.pathname = `/s/${slug}${pathname === '/' ? '' : pathname}`;
    return NextResponse.rewrite(url, { request: { headers } });
  }
  const m = pathname.match(/^\/s\/([a-z0-9-]+)/);
  headers.set('x-salon-base', m ? `/s/${m[1]}` : '');
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/((?!_next/|favicon.ico|sw.js|icons/).*)'],
};
