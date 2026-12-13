/**
 * Email configuration, read from the environment on every call (never cached, so tests and
 * hot reloads see changes). NOTHING is hardcoded: every address and credential comes from env.
 * See `.env.example` for the full list and what each variable means.
 */

export type EmailProviderName = 'smtp' | 'resend' | 'http' | 'log';
export type SenderKind = 'default' | 'auth' | 'support';

const PLACEHOLDER = /^(|changeme|change-me|todo|xxx+|your[-_ ].*|<.*>|\[.*\]|.*placeholder.*|.*example\.(com|org|net)$)$/i;

/** True for an unset value or one of the placeholders shipped in `.env.example`. */
export function isPlaceholder(value: string | undefined | null): boolean {
  return value == null || PLACEHOLDER.test(value.trim());
}

/** The value, or `null` when unset or still a placeholder. */
export function envValue(name: string): string | null {
  const v = process.env[name]?.trim();
  return isPlaceholder(v) ? null : (v as string);
}

export const isProduction = (): boolean => process.env.NODE_ENV === 'production';

function flag(name: string, fallback: boolean): boolean {
  const v = process.env[name]?.trim().toLowerCase();
  if (!v) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v);
}

/** `EMAIL_ENABLED=false` turns delivery off everywhere (messages are logged as skipped). Default on. */
export const emailEnabled = (): boolean => flag('EMAIL_ENABLED', true);

/**
 * Dev/test safety net: when set, EVERY message is delivered to this address instead of its real recipient.
 * Always null in production (AUD-010): a stray variable must never reroute real sign-in codes. The apps also
 * refuse to boot in production when the variable is set (`apps/api/src/env.ts`, `apps/portal/src/boot-env.ts`).
 */
export const devRecipientOverride = (): string | null => (isProduction() ? null : envValue('EMAIL_DEV_RECIPIENT_OVERRIDE'));

/** Print a preview (including links and codes) when nothing can be delivered. Never in production. */
export const devPreviewEnabled = (): boolean => !isProduction() && flag('EMAIL_DEV_PREVIEW', true);

/** The explicit provider, or the first one that has credentials, or `log` (dev preview). */
export function resolveProvider(): EmailProviderName {
  const explicit = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  if (explicit === 'smtp' || explicit === 'resend' || explicit === 'http' || explicit === 'log') return explicit;
  if (envValue('SMTP_HOST')) return 'smtp';
  if (envValue('RESEND_API_KEY')) return 'resend';
  if (envValue('EMAIL_GATEWAY_URL')) return 'http';
  return isProduction() ? 'smtp' : 'log';
}

export type SmtpSettings = {
  host: string;
  port: number;
  /** Implicit TLS (port 465). False means plain connect then STARTTLS when offered. */
  secure: boolean;
  /** Refuse to send unless the connection upgrades to TLS. */
  requireTls: boolean;
  rejectUnauthorized: boolean;
  user: string | null;
  password: string | null;
};

export function smtpSettings(): SmtpSettings | null {
  const host = envValue('SMTP_HOST');
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT) || 587;
  return {
    host,
    port,
    secure: flag('SMTP_SECURE', port === 465),
    requireTls: flag('SMTP_REQUIRE_TLS', true),
    rejectUnauthorized: flag('SMTP_TLS_REJECT_UNAUTHORIZED', true),
    user: envValue('SMTP_USER'),
    password: envValue('SMTP_PASSWORD'),
  };
}

/** The `From:` for a kind of mail. `auth` and `support` fall back to `EMAIL_FROM`. Null when none is configured. */
export function fromAddress(kind: SenderKind = 'default'): string | null {
  const def = envValue('EMAIL_FROM');
  if (kind === 'auth') return envValue('EMAIL_FROM_AUTH') ?? def;
  if (kind === 'support') return envValue('EMAIL_FROM_SUPPORT') ?? def;
  return def;
}

export const replyToAddress = (): string | null => envValue('EMAIL_REPLY_TO') ?? envValue('EMAIL_SUPPORT_ADDRESS');

/** A bare support address shown in email footers ("Questions? Write to ..."). */
export function supportAddress(): string | null {
  const explicit = envValue('EMAIL_SUPPORT_ADDRESS');
  if (explicit) return explicit;
  const from = envValue('EMAIL_FROM_SUPPORT');
  return from ? (/<([^>]+)>/.exec(from)?.[1] ?? from) : null;
}

/**
 * Absolute origin for links in emails. Built outside any request, so there is no Host header to use. Fails
 * loudly in production rather than emailing a `localhost` link to a real person.
 * `PORTAL_ORIGIN` is the app base URL (`APP_BASE_URL` is accepted as an alias).
 */
export function portalOrigin(): string {
  const origin =
    envValue('PORTAL_ORIGIN') ?? envValue('APP_BASE_URL') ?? envValue('NEXT_PUBLIC_PORTAL_ORIGIN') ?? envValue('BETTER_AUTH_URL');
  if (origin) return origin.replace(/\/$/, '');
  if (isProduction()) {
    throw new Error('[email] PORTAL_ORIGIN (the app base URL) must be set in production: it is the origin of every link in an email.');
  }
  return 'http://localhost:3000';
}
