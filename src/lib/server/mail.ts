import 'server-only';
import { binding, envVar } from './db';

/**
 * Email through Cloudflare Email Service (the `send_email` binding named EMAIL in wrangler.jsonc).
 * The sender domain must be onboarded in Cloudflare Email Service. Without the binding
 * (local development, tests) the message is only logged.
 */
export type Mail = { to: string; subject: string; text: string; ics?: string };

type SendEmail = {
  send(m: {
    from: string | { name: string; email: string };
    to: string;
    subject: string;
    text: string;
    attachments?: { disposition: 'attachment'; filename: string; type: string; content: string }[];
  }): Promise<{ messageId: string }>;
};

const emailBinding = () => binding<SendEmail>('EMAIL');

export async function mailConfigured() {
  return !!(await envVar('MAIL_FROM')) && !!(await emailBinding());
}

export async function sendMail(m: Mail, fromName?: string): Promise<{ ok: boolean; error?: string }> {
  const from = await envVar('MAIL_FROM');
  const email = from ? await emailBinding() : null;
  if (!email || !from) {
    console.info(`[mail:dev] to=${m.to} subject=${m.subject}\n${m.text}`);
    return { ok: true };
  }
  try {
    await email.send({
      from: fromName ? { name: fromName, email: from } : from,
      to: m.to,
      subject: m.subject,
      text: m.text,
      attachments: m.ics
        ? [{ disposition: 'attachment', filename: 'appointment.ics', type: 'text/calendar', content: m.ics }]
        : undefined,
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
