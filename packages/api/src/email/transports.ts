/** Delivery transports. Each takes a fully-resolved envelope and returns a message id, or throws. */
import { envValue, smtpSettings, type EmailProviderName } from './config';

export type Envelope = {
  from: string;
  to: string;
  replyTo?: string | null;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
};

type Mailer = { sendMail(m: Record<string, unknown>): Promise<{ messageId?: string }> };
type CreateTransport = (options: Record<string, unknown>) => unknown;
let cached: { key: string; mailer: Mailer } | null = null;

async function smtp(env: Envelope): Promise<string> {
  const s = smtpSettings();
  if (!s) throw new Error('smtp_not_configured');
  const key = JSON.stringify(s);
  if (!cached || cached.key !== key) {
    // Variable specifier: nodemailer is loaded only when SMTP is actually used.
    const name = 'nodemailer';
    const mod = (await import(/* webpackIgnore: true */ name)) as { default?: { createTransport?: CreateTransport }; createTransport?: CreateTransport };
    const create = mod.createTransport ?? mod.default?.createTransport;
    if (!create) throw new Error('smtp_transport_unavailable');
    cached = {
      key,
      mailer: create({
        host: s.host,
        port: s.port,
        secure: s.secure,
        requireTLS: !s.secure && s.requireTls,
        auth: s.user && s.password ? { user: s.user, pass: s.password } : undefined,
        tls: { rejectUnauthorized: s.rejectUnauthorized },
        pool: true,
        connectionTimeout: 10_000,
        socketTimeout: 20_000,
      }) as Mailer,
    };
  }
  const info = await cached.mailer.sendMail({
    from: env.from, to: env.to, replyTo: env.replyTo ?? undefined,
    subject: env.subject, text: env.text, html: env.html, headers: env.headers,
  });
  return info.messageId ?? `SMTP-${Date.now()}`;
}

async function resend(env: Envelope): Promise<string> {
  const apiKey = envValue('RESEND_API_KEY');
  if (!apiKey) throw new Error('resend_not_configured');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.from, to: [env.to], subject: env.subject, text: env.text,
      ...(env.html ? { html: env.html } : {}),
      ...(env.replyTo ? { reply_to: env.replyTo } : {}),
      ...(env.headers ? { headers: env.headers } : {}),
    }),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`Resend ${res.status}`);
  try { return JSON.parse(raw)?.id ?? `RS-${Date.now()}`; } catch { return `RS-${Date.now()}`; }
}

async function http(env: Envelope): Promise<string> {
  const url = envValue('EMAIL_GATEWAY_URL');
  const token = envValue('EMAIL_GATEWAY_TOKEN');
  if (!url) throw new Error('http_not_configured');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(env),
  });
  if (!res.ok) throw new Error(`Email gateway ${res.status}`);
  return `HTTP-${Date.now()}`;
}

/** True when the provider has everything it needs. */
export function providerReady(p: EmailProviderName): boolean {
  if (p === 'smtp') return !!smtpSettings();
  if (p === 'resend') return !!envValue('RESEND_API_KEY');
  if (p === 'http') return !!envValue('EMAIL_GATEWAY_URL');
  return false;
}

export const deliver = (p: Exclude<EmailProviderName, 'log'>, env: Envelope): Promise<string> =>
  p === 'smtp' ? smtp(env) : p === 'resend' ? resend(env) : http(env);
