import { afterEach, describe, expect, it, vi } from 'vitest';

import { isPlaceholder, resolveProvider } from '../config';
import { redact, sendEmail, sendEmailSafe } from '../send';
import { templates } from '../templates';

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('R2.5: the notice to the address an account left', () => {
  it('masks the new address (the old one may be read by someone else) and offers a password reset', () => {
    const b = templates.emailChanged('abebe@example.com', 'https://gezalink.test/auth/forgot-password');
    expect(b.text).toContain('a***@example.com');
    expect(b.text).not.toContain('abebe');
    expect(b.text).toContain('https://gezalink.test/auth/forgot-password');
  });
});

describe('email', () => {
  it('treats .env.example placeholders as unset', () => {
    for (const v of ['', 'your-smtp-host', 'changeme', '<key>']) expect(isPlaceholder(v)).toBe(true);
    expect(isPlaceholder('smtp.mailer.net')).toBe(false);
  });
  it('dev with nothing configured previews and does not throw', async () => {
    vi.stubEnv('NODE_ENV', 'development'); vi.stubEnv('EMAIL_PROVIDER', ''); vi.stubEnv('SMTP_HOST', 'your-smtp-host');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveProvider()).toBe('log');
    expect((await sendEmail({ to: 'a@b.test', subject: 's', text: 't' })).delivered).toBe(false);
  });
  it('production without config throws, and the safe sender swallows it without leaking the link', async () => {
    vi.stubEnv('NODE_ENV', 'production'); vi.stubEnv('EMAIL_PROVIDER', 'smtp'); vi.stubEnv('SMTP_HOST', '');
    await expect(sendEmail({ to: 'a@b.test', subject: 's', text: 't' })).rejects.toThrow(/not configured/);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendEmailSafe({ to: 'a@b.test', subject: 's', text: 'https://x/reset?token=SECRET' })).toBeNull();
    expect(JSON.stringify(err.mock.calls)).not.toContain('SECRET');
  });
  it('EMAIL_ENABLED=false skips', async () => {
    vi.stubEnv('EMAIL_ENABLED', 'false'); vi.spyOn(console, 'info').mockImplementation(() => {});
    expect((await sendEmail({ to: 'a@b.test', subject: 's', text: 't' })).delivered).toBe(false);
  });
  it('redacts links and codes', () => { expect(redact('see https://a/b?t=1 code 123456')).toBe('see [url] code [code]'); });
  it('templates carry the link/code in both parts and escape input', () => {
    const t = templates.passwordReset('https://x.test/r?t=1&u=2');
    expect(t.text).toContain('https://x.test/r?t=1&u=2');
    expect(t.html).toContain('t=1&amp;u=2');
    expect(templates.otp('654321').text).toContain('654321');
    expect(templates.welcome('<b>x</b>', 'https://x.test').html).not.toContain('<b>x</b>');
  });
});
