import { redirect } from 'next/navigation';
import { translate } from '@/i18n/dict';

// Read DEFAULT_SALON per request: it is a Worker variable, not a build-time value.
export const dynamic = 'force-dynamic';

/** Platform root. With DEFAULT_SALON set (demo or single-salon install) it opens that salon. */
export default function Home() {
  if (process.env.DEFAULT_SALON) redirect(`/s/${process.env.DEFAULT_SALON}`);
  return (
    <main className="app">
      <h1>{translate('en', 'landing.title')}</h1>
      <p className="muted">{translate('en', 'landing.text')}</p>
      <h1>{translate('es', 'landing.title')}</h1>
      <p className="muted">{translate('es', 'landing.text')}</p>
    </main>
  );
}
