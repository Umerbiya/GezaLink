import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  verify: vi.fn(),
  role: 'super_admin',
  lockedMs: 0,
  signInEmail: vi.fn(),
  sendOtp: vi.fn(),
  recordFailed: vi.fn(),
  mark: vi.fn(),
}));

vi.mock('@Gezalink/api/ratelimit', () => ({ enforceRatelimit: async () => {} }));
vi.mock('@Gezalink/api/auth-server', () => ({
  auth: {
    api: {
      signInEmail: h.signInEmail,
      sendVerificationOTP: h.sendOtp,
    },
  },
}));
vi.mock('@Gezalink/auth/admin', () => ({ verifyCredentialByEmail: h.verify }));
vi.mock('@Gezalink/api/login-lockout', () => ({
  loginLockRemainingMs: async () => h.lockedMs,
  recordFailedLogin: h.recordFailed,
  clearFailedLogins: async () => {},
  markPasswordVerified: h.mark,
}));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    profile: { findUnique: async () => ({ role: h.role, assignment_status: 'active' }) },
  },
}));

import { POST } from './route';

const req = (email = 'a@x.com', password = 'pw') => {
  const fd = new FormData();
  fd.set('email', email);
  fd.set('password', password);
  return { headers: new Headers({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }), formData: async () => fd } as never;
};

beforeEach(() => {
  vi.clearAllMocks();
  h.role = 'super_admin';
  h.lockedMs = 0;
  h.verify.mockResolvedValue({ ok: true, user: { id: 'u1', rawEmail: 'a@x.com' } });
  h.signInEmail.mockResolvedValue(new Response('{}'));
  h.sendOtp.mockResolvedValue({});
});

describe('POST /api/auth/login', () => {
  it.each(['super_admin', 'city_admin', 'city_finance'])(
    '%s with the right password and no code gets needs2fa and no session',
    async (role) => {
      h.role = role;
      const res = await POST(req());
      expect(await res.json()).toEqual({ needs2fa: true, email: 'a@x.com' });
      expect(h.signInEmail).not.toHaveBeenCalled();
      expect(h.mark).toHaveBeenCalledWith('a@x.com');
    },
  );

  it.each(['admin', 'moderator', 'finance'])('%s (a v2 value) needs the second factor as well', async (role) => {
    h.role = role;
    expect((await (await POST(req())).json()).needs2fa).toBe(true);
    expect(h.signInEmail).not.toHaveBeenCalled();
  });

  it.each(['subcity_admin', 'intake_agent', 'advisor', 'tenant'])(
    '%s lost staff access in v2 (R8): refused at the portal door, with no session and no code',
    async (role) => {
      h.role = role;
      const res = await POST(req());
      expect(res.status).toBe(403);
      expect(h.signInEmail).not.toHaveBeenCalled();
      expect(h.sendOtp).not.toHaveBeenCalled();
    },
  );

  it('counts a wrong password and refuses a locked account before checking it', async () => {
    h.verify.mockResolvedValue({ ok: false, user: null });
    expect((await POST(req())).status).toBe(401);
    expect(h.recordFailed).toHaveBeenCalledWith('a@x.com');

    h.lockedMs = 600_000;
    h.verify.mockClear();
    const res = await POST(req());
    expect(res.status).toBe(429);
    expect(h.verify).not.toHaveBeenCalled();
  });
});
