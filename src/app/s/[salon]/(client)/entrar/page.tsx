import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/AuthForm';
import { homeFor } from '@/lib/server/auth';
import { salonContext } from '@/lib/server/context';

export default async function SignIn({ params, searchParams }: PageProps<'/s/[salon]/entrar'>) {
  const { salon: slug } = await params;
  const { next } = await searchParams;
  const { user, roles, base, t, locale } = await salonContext(slug);
  const nextPath = typeof next === 'string' && /^[a-z/-]+$/.test(next) ? next : '';
  if (user && roles.length) redirect(nextPath === 'reservar' ? `${base}/reservar` : `${base}${homeFor(roles)}`);
  return (
    <>
      <h1>{t('auth.title')}</h1>
      <AuthForm slug={slug} locale={locale} next={nextPath} />
    </>
  );
}
