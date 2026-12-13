import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sendEmail, sendEmailSafe } from '../send';

const GATEWAY = 'https://mail.gateway.net/send';
const NAMES = [
  'EMAIL_PROVIDER', 'EMAIL_ENABLED', 'SMTP_HOST', 'RESEND_API_KEY', 'EMAIL_GATEWAY_URL', 'EMAIL_GATEWAY_TOKEN',
  'EMAIL_FROM', 'EMAIL_FROM_AUTH', 'EMAIL_DEV_RECIPIENT_OVERRIDE', 'EMAIL_DEV_PREVIEW', 'EMAIL_REPLY_TO',
];
let fetchMock: ReturnType<typeof vi.fn>;

/** An http-gateway setup that delivers through the mocked fetch. */
function gatewayEnv(nodeEnv: string) {
  for (const n of NAMES) vi.stubEnv(n, '');
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('EMAIL_PROVIDER', 'http');
  vi.stubEnv('EMAIL_GATEWAY_URL', GATEWAY);
  vi.stubEnv('EMAIL_FROM', 'Gezalink <hello@gezalink.et>');
}
const sentEnvelope = () => JSON.parse(fetchMock.mock.calls[0][1].body as string);

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '' });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('sendEmail recipient override', () => {
  it('is honoured in dev: delivered to the override, subject names the real recipient', async () => {
    gatewayEnv('development');
    vi.stubEnv('EMAIL_DEV_RECIPIENT_OVERRIDE', 'dev@inbox.test');
    const r = await sendEmail({ to: 'real@person.test', subject: 'Your code', text: 't' });
    expect(r.delivered).toBe(true);
    expect(sentEnvelope()).toMatchObject({ to: 'dev@inbox.test', subject: '[to real@person.test] Your code' });
  });
  it('is ignored in production: delivered to the real recipient, subject untouched (AUD-010)', async () => {
    gatewayEnv('production');
    vi.stubEnv('EMAIL_DEV_RECIPIENT_OVERRIDE', 'dev@inbox.test');
    await sendEmail({ to: 'real@person.test', subject: 'Your code', text: 't' });
    expect(sentEnvelope()).toMatchObject({ to: 'real@person.test', subject: 'Your code' });
  });
});

describe('sendEmail sender and switches', () => {
  it('uses the auth sender for sender: auth', async () => {
    gatewayEnv('production');
    vi.stubEnv('EMAIL_FROM_AUTH', 'Gezalink <no-reply@gezalink.et>');
    await sendEmail({ to: 'a@b.test', subject: 's', text: 't', sender: 'auth' });
    expect(sentEnvelope().from).toBe('Gezalink <no-reply@gezalink.et>');
  });
  it('production with no sender address throws instead of sending', async () => {
    gatewayEnv('production');
    vi.stubEnv('EMAIL_FROM', '');
    await expect(sendEmail({ to: 'a@b.test', subject: 's', text: 't' })).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('production with the provider unconfigured throws', async () => {
    gatewayEnv('production');
    vi.stubEnv('EMAIL_GATEWAY_URL', 'your-http-gateway-url');
    await expect(sendEmail({ to: 'a@b.test', subject: 's', text: 't' })).rejects.toThrow(/not configured/);
  });
  it('EMAIL_ENABLED=false skips without sending, in production too', async () => {
    gatewayEnv('production');
    vi.stubEnv('EMAIL_ENABLED', 'false');
    vi.spyOn(console, 'info').mockImplementation(() => {});
    expect(await sendEmail({ to: 'a@b.test', subject: 's', text: 't' })).toMatchObject({ delivered: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('dev with nothing configured previews to the console and delivers nothing', async () => {
    gatewayEnv('development');
    vi.stubEnv('EMAIL_PROVIDER', 'log');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await sendEmail({ to: 'a@b.test', subject: 's', text: 'code 123456' })).delivered).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('production never prints a preview', async () => {
    gatewayEnv('production');
    vi.stubEnv('EMAIL_PROVIDER', 'log');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(sendEmail({ to: 'a@b.test', subject: 's', text: 'code 123456' })).rejects.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('sendEmailSafe', () => {
  it('never throws, returns null, and logs neither the body, a link nor a code', async () => {
    gatewayEnv('production');
    // The failing transport echoes the secrets back, as a hostile gateway or a verbose driver might.
    fetchMock.mockRejectedValue(new Error('upstream said: https://x.test/reset?token=SECRET and code 987654'));
    const out = vi.spyOn(console, 'error').mockImplementation(() => {});
    const all = [vi.spyOn(console, 'info'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')];
    all.forEach((s) => s.mockImplementation(() => {}));
    const res = await sendEmailSafe({
      to: 'person@gezalink.test', subject: 'Reset', text: 'Open https://x.test/reset?token=SECRET code 987654', category: 'auth.reset',
    });
    expect(res).toBeNull();
    const logged = JSON.stringify([out.mock.calls, ...all.map((s) => s.mock.calls)]);
    expect(out).toHaveBeenCalledOnce();
    expect(logged).toContain('auth.reset');
    for (const secret of ['SECRET', '987654', 'https://x.test', 'Open ']) expect(logged).not.toContain(secret);
    expect(logged).not.toContain('person@gezalink.test'); // recipient is masked
  });
  it('returns the result on success', async () => {
    gatewayEnv('production');
    expect(await sendEmailSafe({ to: 'a@b.test', subject: 's', text: 't' })).toMatchObject({ delivered: true });
  });
});
