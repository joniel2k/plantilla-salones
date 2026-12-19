import 'server-only';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { all, envVar, first, run, uuid } from './db';
import { mailConfigured, sendMail } from './mail';

/**
 * Passwordless sign-in: a 6-digit code by email, then a session cookie.
 * Runs entirely in the Worker and D1, no outside auth service.
 */
export type Role = 'manager' | 'stylist' | 'client';
export type User = { id: string; email: string | null; name: string; phone: string | null; locale: 'en' | 'es' | null };

const COOKIE = 'sid';
const SESSION_DAYS = 30;
const CODE_MIN = 10;

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function hmac(text: string) {
  const secret = (await envVar('AUTH_SECRET')) ?? 'dev-secret-change-me';
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
const sha256 = async (t: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));

function randomCode() {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return String(b[0] % 1_000_000).padStart(6, '0');
}

function randomToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Demo accounts (*.test) see their code on screen when DEMO_LOGIN=1; in development, everyone does. */
export async function codeShownOnScreen(email: string) {
  if (process.env.NODE_ENV !== 'production' && !(await mailConfigured())) return true;
  return (await envVar('DEMO_LOGIN')) === '1' && email.toLowerCase().endsWith('.test');
}

export async function requestCode(emailRaw: string, salonName: string, locale: 'en' | 'es') {
  const email = emailRaw.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) return { ok: false as const, reason: 'invalid' as const };
  const recent = await first<{ n: number }>(
    `select count(*) n from auth_codes where email = ? and created_at > ?`,
    email,
    Date.now() - CODE_MIN * 60_000,
  );
  if ((recent?.n ?? 0) >= 3) return { ok: false as const, reason: 'rate' as const };
  const code = randomCode();
  await run(
    `insert into auth_codes (email, code_hash, expires_at) values (?, ?, ?)`,
    email,
    await hmac(`${email}:${code}`),
    Date.now() + CODE_MIN * 60_000,
  );
  const show = await codeShownOnScreen(email);
  if (!show) {
    const text =
      locale === 'es'
        ? `Tu código para entrar en ${salonName} es ${code}. Caduca en ${CODE_MIN} minutos.`
        : `Your ${salonName} sign-in code is ${code}. It expires in ${CODE_MIN} minutes.`;
    await sendMail({ to: email, subject: locale === 'es' ? `Código: ${code}` : `Code: ${code}`, text });
  }
  return { ok: true as const, devCode: show ? code : undefined };
}

export async function verifyCode(emailRaw: string, code: string) {
  const email = emailRaw.trim().toLowerCase();
  const row = await first<{ id: number; code_hash: string; attempts: number }>(
    `select id, code_hash, attempts from auth_codes where email = ? and used = 0 and expires_at > ? order by created_at desc limit 1`,
    email,
    Date.now(),
  );
  if (!row || row.attempts >= 5) return null;
  if (!sameText(row.code_hash, await hmac(`${email}:${code.trim()}`))) {
    await run(`update auth_codes set attempts = attempts + 1 where id = ?`, row.id);
    return null;
  }
  await run(`update auth_codes set used = 1 where id = ?`, row.id);
  await run(`insert into users (id, email) values (?, ?) on conflict (email) do nothing`, uuid(), email);
  const user = (await first<User>(`select id, email, name, phone, locale from users where email = ?`, email))!;
  const token = randomToken();
  await run(
    `insert into sessions (token_hash, user_id, expires_at) values (?, ?, ?)`,
    await sha256(token),
    user.id,
    Date.now() + SESSION_DAYS * 86_400_000,
  );
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 86400,
  });
  return user;
}

export const getUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  return first<User>(
    `select u.id, u.email, u.name, u.phone, u.locale from sessions s join users u on u.id = s.user_id
     where s.token_hash = ? and s.expires_at > ?`,
    await sha256(token),
    Date.now(),
  );
});

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await run(`delete from sessions where token_hash = ?`, await sha256(token));
  jar.delete(COOKIE);
}

export const getRoles = cache(async (userId: string, salonId: string): Promise<Role[]> =>
  (await all<{ role: Role }>(`select role from memberships where user_id = ? and salon_id = ? and active = 1`, userId, salonId)).map(
    (r) => r.role,
  ),
);

/** Shell a person lands in after signing in: their highest role in this salon. */
export function homeFor(roles: Role[]) {
  if (roles.includes('manager')) return '/admin/panel';
  if (roles.includes('stylist')) return '/staff/hoy';
  return '/mis-citas';
}

export async function myStaffId(userId: string, salonId: string) {
  const s = await first<{ id: string }>(`select id from staff where user_id = ? and salon_id = ? and active = 1`, userId, salonId);
  return s?.id ?? null;
}
