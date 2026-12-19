import { binding } from '@/lib/server/db';

type R2Object = { body: ReadableStream; httpMetadata?: { contentType?: string } };
type R2 = { get(key: string): Promise<R2Object | null> };

/** Serves style catalog images uploaded by managers from R2. */
export async function GET(_req: Request, ctx: RouteContext<'/media/[...key]'>) {
  const { key } = await ctx.params;
  const bucket = await binding<R2>('MEDIA');
  const obj = bucket ? await bucket.get(key.join('/')) : null;
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, {
    headers: { 'content-type': obj.httpMetadata?.contentType ?? 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' },
  });
}
