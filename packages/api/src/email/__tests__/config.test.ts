import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  devRecipientOverride, fromAddress, isPlaceholder, resolveProvider, smtpSettings,
} from '../config';

/** Names the email config reads; cleared before each case so a developer's shell cannot leak in. */
const EMAIL_ENV = [
  'EMAIL_PROVIDER', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_REQUIRE_TLS', 'SMTP_TLS_REJECT_UNAUTHORIZED',
  'SMTP_USER', 'SMTP_PASSWORD', 'RESEND_API_KEY', 'EMAIL_GATEWAY_URL', 'EMAIL_FROM', 'EMAIL_FROM_AUTH',
  'EMAIL_FROM_SUPPORT', 'EMAIL_DEV_RECIPIENT_OVERRIDE',
];
function clean(nodeEnv: string) {
  for (const n of EMAIL_ENV) vi.stubEnv(n, '');
  vi.stubEnv('NODE_ENV', nodeEnv);
}
afterEach(() => vi.unstubAllEnvs());

describe('resolveProvider', () => {
  it('an explicit provider wins over any credentials', () => {
    clean('development');
    vi.stubEnv('SMTP_HOST', 'smtp.mailer.net'); vi.stubEnv('RESEND_API_KEY', 're_live_abc');
    for (const p of ['smtp', 'resend', 'http', 'log'] as const) {
      vi.stubEnv('EMAIL_PROVIDER', p.toUpperCase());
      expect(resolveProvider()).toBe(p);
    }
  });
  it('an unknown explicit value falls through to detection', () => {
    clean('development');
    vi.stubEnv('EMAIL_PROVIDER', 'carrier-pigeon'); vi.stubEnv('RESEND_API_KEY', 're_live_abc');
    expect(resolveProvider()).toBe('resend');
  });
  it('detects by credentials in the order smtp, resend, http', () => {
    clean('development');
    vi.stubEnv('EMAIL_GATEWAY_URL', 'https://mail.gateway.net/send');
    expect(resolveProvider()).toBe('http');
    vi.stubEnv('RESEND_API_KEY', 're_live_abc');
    expect(resolveProvider()).toBe('resend');
    vi.stubEnv('SMTP_HOST', 'smtp.mailer.net');
    expect(resolveProvider()).toBe('smtp');
  });
  it('a placeholder credential does not count', () => {
    clean('development');
    vi.stubEnv('SMTP_HOST', 'your-smtp-host'); vi.stubEnv('RESEND_API_KEY', 'your-resend-api-key');
    expect(resolveProvider()).toBe('log');
  });
  it('with nothing configured the default is smtp in production and log in dev', () => {
    clean('production');
    expect(resolveProvider()).toBe('smtp');
    clean('development');
    expect(resolveProvider()).toBe('log');
    clean('test');
    expect(resolveProvider()).toBe('log');
  });
});

describe('devRecipientOverride', () => {
  it('is honoured in dev and test', () => {
    for (const env of ['development', 'test']) {
      clean(env);
      vi.stubEnv('EMAIL_DEV_RECIPIENT_OVERRIDE', 'dev@inbox.test');
      expect(devRecipientOverride()).toBe('dev@inbox.test');
    }
  });
  it('is null in production even when set (AUD-010)', () => {
    clean('production');
    vi.stubEnv('EMAIL_DEV_RECIPIENT_OVERRIDE', 'dev@inbox.test');
    expect(devRecipientOverride()).toBeNull();
  });
  it('is null when unset', () => {
    clean('development');
    expect(devRecipientOverride()).toBeNull();
  });
});

describe('isPlaceholder', () => {
  it('flags unset, empty and the .env.example shapes', () => {
    for (const v of [undefined, null, '', '  ', 'changeme', 'change-me', 'TODO', 'xxx', 'your-smtp-host', 'your_key',
      '<key>', '[key]', 'a-placeholder-value', 'host.example.com', 'x@example.org']) {
      expect(isPlaceholder(v)).toBe(true);
    }
  });
  it('does not flag a real value', () => {
    for (const v of ['smtp.mailer.net', 'Gezalink <no-reply@gezalink.et>', 're_live_abc']) expect(isPlaceholder(v)).toBe(false);
  });
});

describe('smtpSettings', () => {
  it('is null without a real host', () => {
    clean('development');
    expect(smtpSettings()).toBeNull();
    vi.stubEnv('SMTP_HOST', 'your-smtp-host');
    expect(smtpSettings()).toBeNull();
  });
  it('defaults to port 587, STARTTLS required, certificate checked, no auth', () => {
    clean('production');
    vi.stubEnv('SMTP_HOST', 'smtp.mailer.net');
    expect(smtpSettings()).toEqual({
      host: 'smtp.mailer.net', port: 587, secure: false, requireTls: true, rejectUnauthorized: true, user: null, password: null,
    });
  });
  it('secure follows port 465 unless SMTP_SECURE says otherwise', () => {
    clean('production');
    vi.stubEnv('SMTP_HOST', 'smtp.mailer.net'); vi.stubEnv('SMTP_PORT', '465');
    expect(smtpSettings()?.secure).toBe(true);
    vi.stubEnv('SMTP_SECURE', 'false');
    expect(smtpSettings()?.secure).toBe(false);
    vi.stubEnv('SMTP_PORT', '587'); vi.stubEnv('SMTP_SECURE', 'true');
    expect(smtpSettings()?.secure).toBe(true);
  });
  it('requireTls and rejectUnauthorized are on by default and off only when asked', () => {
    clean('production');
    vi.stubEnv('SMTP_HOST', 'smtp.mailer.net');
    vi.stubEnv('SMTP_REQUIRE_TLS', 'false'); vi.stubEnv('SMTP_TLS_REJECT_UNAUTHORIZED', 'false');
    expect(smtpSettings()).toMatchObject({ requireTls: false, rejectUnauthorized: false });
  });
  it('reads the credentials and treats a placeholder one as absent', () => {
    clean('production');
    vi.stubEnv('SMTP_HOST', 'smtp.mailer.net'); vi.stubEnv('SMTP_USER', 'mailer'); vi.stubEnv('SMTP_PASSWORD', 'your-smtp-password');
    expect(smtpSettings()).toMatchObject({ user: 'mailer', password: null });
  });
});

describe('fromAddress', () => {
  it('auth and support fall back to EMAIL_FROM, and the default is EMAIL_FROM', () => {
    clean('production');
    vi.stubEnv('EMAIL_FROM', 'Gezalink <hello@gezalink.et>');
    expect(fromAddress()).toBe('Gezalink <hello@gezalink.et>');
    expect(fromAddress('auth')).toBe('Gezalink <hello@gezalink.et>');
    expect(fromAddress('support')).toBe('Gezalink <hello@gezalink.et>');
  });
  it('a specific sender wins for its own kind only', () => {
    clean('production');
    vi.stubEnv('EMAIL_FROM', 'Gezalink <hello@gezalink.et>');
    vi.stubEnv('EMAIL_FROM_AUTH', 'Gezalink <no-reply@gezalink.et>');
    expect(fromAddress('auth')).toBe('Gezalink <no-reply@gezalink.et>');
    expect(fromAddress('support')).toBe('Gezalink <hello@gezalink.et>');
    expect(fromAddress()).toBe('Gezalink <hello@gezalink.et>');
  });
  it('a placeholder specific sender falls back; nothing configured is null', () => {
    clean('production');
    vi.stubEnv('EMAIL_FROM_AUTH', 'your-no-reply-sender');
    expect(fromAddress('auth')).toBeNull();
    vi.stubEnv('EMAIL_FROM', 'Gezalink <hello@gezalink.et>');
    expect(fromAddress('auth')).toBe('Gezalink <hello@gezalink.et>');
  });
});
