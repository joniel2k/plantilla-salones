/**
 * Worker entry: the Next.js app built by OpenNext, plus a cron handler for
 * 24 h reminders (wrangler.jsonc → triggers.crons).
 */
// @ts-expect-error built by `opennextjs-cloudflare build`
import { default as handler } from './.open-next/worker.js';
import { setEnv } from './src/lib/server/db';
import { sendReminders } from './src/lib/server/notify';

export default {
  fetch: handler.fetch,
  async scheduled(_event: unknown, env: Record<string, unknown>, ctx: { waitUntil(p: Promise<unknown>): void }) {
    setEnv(env);
    ctx.waitUntil(sendReminders());
  },
};
