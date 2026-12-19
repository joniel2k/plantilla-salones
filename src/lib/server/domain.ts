import { first } from './db';

/** Used by the proxy (no React, no server-only marker). */
export async function slugForDomain(domain: string): Promise<string | null> {
  const s = await first<{ slug: string }>(`select slug from salons where domain = ?`, domain.toLowerCase());
  return s?.slug ?? null;
}
