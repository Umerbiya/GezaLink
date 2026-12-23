/**
 * Who may set a password (security fix 2026-12-22). A signed-in session alone is never enough: a new password needs the current
 * one, or a fresh one-time proof of the account's phone or email. Runs the real Server Actions against the real Better Auth
 * instance; only the SMS and email transports and Next's request headers are stand-ins.
 */

import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';

import { hasDatabase } from './db-harness';

const { jar, sent, blocked } = vi.hoisted(() => ({ jar: new Map<string, string>(), sent: new Map<string, string>(), blocked: new Set<string>() }));

vi.mock('../redis', async (original) => ({
  ...(await original<object>()),
  slidingWindowAllow: async (key: string) => !blocked.has(key),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') } : {}),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void (value ? jar.set(name, value) : jar.delete(name)),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock('../sms', () => ({
  sendAuthOtpSms: async (to: string, body: string) => void sent.set(to, body.match(/\d{6}/)![0]),
}));
vi.mock('../email', () => {
  const noop = async () => {};
  return {
    sendAuthOtpEmail: async (to: string, otp: string) => void sent.set(to, otp),
    sendPasswordResetEmail: async (to: string, url: string) => void sent.set(to, url),
    sendVerifyEmailLink: async (to: string, url: string) => void sent.set(to, url),
    sendEmailChangeConfirmation: async (to: string, _n: string, url: string) => void sent.set(to, url),
    sendEmailChangedNotice: noop,
    sendPasswordChangedEmail: noop,
    sendWelcomeEmail: noop,
  };
});

const OLD = 'Original-Passw0rd';
const NEW = 'Chosen-Passw0rd-2';

let admin: Client;
const emails: string[] = [];
const phones: string[] = [];

const newPhone = () => {
  const p = `+2519${String(randomInt(10_000_000, 99_999_999))}`;
  phones.push(p);
  return p;
};
const newEmail = () => {
  const e = `pw-${randomUUID().slice(0, 12)}@example.test`;
  emails.push(e);
  return e;
};

async function load() {
  return { actions: await import('../public/auth'), auth: (await import('../auth-server')).auth };
}

/** Registers the way the web modal does: code, then name and password. Leaves the jar signed in. */
async function register(channel: 'phone' | 'email') {
  const { actions } = await load();
  jar.clear();
  const id = channel === 'phone' ? newPhone() : newEmail();
  if (channel === 'phone') await actions.startPhoneRegistration(id);
  else await actions.startEmailRegistration(id);
  const verified = channel === 'phone' ? await actions.verifyOtpAction(id, sent.get(id)!) : await actions.verifyEmailRegistrationOtp(id, sent.get(id)!);
  const userId = verified.user!.id;
  expect(await actions.completeRegistration(userId, { fullName: 'Test Person', password: OLD })).toEqual({ success: true });
  return { id, userId };
}

/** An ordinary signed-in session: password sign-in, no one-time code. */
async function signIn(identifier: string, password = OLD) {
  const { actions } = await load();
  jar.clear();
  return actions.signInWithPassword(identifier, password);
}

/** Whether `password` opens the account, without touching the current jar. */
async function opens(identifier: string, password: string) {
  const kept = new Map(jar);
  const ok = (await signIn(identifier, password)).success;
  jar.clear();
  kept.forEach((v, k) => jar.set(k, v));
  return ok;
}

const cookieHeaders = () => new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') });
const ageSessions = (userId: string) =>
  admin.query(`UPDATE ba_session SET "createdAt" = now() - interval '1 hour' WHERE "userId" = $1::uuid`, [userId]);

describe.skipIf(!hasDatabase)('setting a password needs more than a session', () => {
  beforeAll(async () => {
    process.env.BETTER_AUTH_URL = 'http://localhost:3000';
    admin = new Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    await admin.connect();
  });

  beforeEach(() => jar.clear());

  afterAll(async () => {
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM ba_user WHERE email = ANY($1) OR "phoneNumber" = ANY($2)', [emails, phones]);
    const ids = rows.map((r) => r.id);
    await admin.query('SET session_replication_role = replica');
    for (const [table, column] of [['verifications', 'profile_id'], ['profiles', 'id'], ['ba_session', '"userId"'], ['ba_account', '"userId"'], ['ba_user', 'id']]) {
      await admin.query(`DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`, [ids]);
    }
    await admin.end();
  });

  describe.each(['phone', 'email'] as const)('a %s-only account', (channel) => {
    it('cannot have its password replaced from an ordinary session', async () => {
      const { actions } = await load();
      const me = await register(channel);
      await ageSessions(me.userId);
      expect((await signIn(me.id)).success).toBe(true);

      expect((await actions.setNewPassword(NEW)).success).toBe(false);
      await actions.completeRegistration(me.userId, { fullName: 'Test Person', password: NEW });

      expect(await opens(me.id, NEW)).toBe(false);
      expect(await opens(me.id, OLD)).toBe(true);
    });

    it('recovers with a one-time code, once per code', async () => {
      const { actions } = await load();
      const me = await register(channel);
      jar.clear();
      await actions.startPasswordReset(channel, me.id);
      expect((await actions.verifyResetOtp(channel, me.id, sent.get(me.id)!)).success).toBe(true);

      expect(await actions.setNewPassword(NEW)).toEqual({ success: true });
      expect((await actions.setNewPassword('Another-Passw0rd-3')).success).toBe(false);
      expect(await opens(me.id, NEW)).toBe(true);
      expect(await opens(me.id, OLD)).toBe(false);
    });

    it('refuses an expired recovery proof', async () => {
      const { actions } = await load();
      const me = await register(channel);
      jar.clear();
      await actions.startPasswordReset(channel, me.id);
      await actions.verifyResetOtp(channel, me.id, sent.get(me.id)!);
      await admin.query(`UPDATE ba_verification SET "expiresAt" = now() - interval '1 second' WHERE value = $1`, [me.userId]);

      expect((await actions.setNewPassword(NEW)).success).toBe(false);
      expect(await opens(me.id, OLD)).toBe(true);
    });
  });

  it('refuses a caller with no session', async () => {
    const { actions } = await load();
    expect((await actions.setNewPassword(NEW)).code).toBe('unauthorized');
    expect((await actions.completeRegistration(randomUUID(), { fullName: 'X Y', password: NEW })).code).toBe('unauthorized');
  });

  it('gives a passwordless account its first password right after the code, and not later from a bare session', async () => {
    const { actions } = await load();
    const phone = newPhone();
    await actions.startPhoneRegistration(phone);
    const { user } = await actions.verifyOtpAction(phone, sent.get(phone)!);
    // abandoned: the verification is now older than the proof lasts
    await admin.query(`UPDATE ba_verification SET "expiresAt" = now() - interval '1 second' WHERE value = $1`, [user!.id]);
    expect((await actions.completeRegistration(user!.id, { fullName: 'Test Person', password: NEW })).success).toBe(false);

    jar.clear();
    await actions.requestOtpAction(phone);
    await actions.verifyOtpAction(phone, sent.get(phone)!);
    expect(await actions.completeRegistration(user!.id, { fullName: 'Test Person', password: NEW })).toEqual({ success: true });
    expect(await opens(phone, NEW)).toBe(true);
  });

  it('/change-password needs the right current password and signs other devices out', async () => {
    const { auth } = await load();
    const me = await register('email');
    await signIn(me.id);
    const other = cookieHeaders();
    await signIn(me.id);
    const headers = cookieHeaders();

    await expect(auth.api.changePassword({ body: { currentPassword: 'wrong-password', newPassword: NEW }, headers })).rejects.toThrow();
    await expect(auth.api.changePassword({ body: { newPassword: NEW } as never, headers })).rejects.toThrow();
    expect(await opens(me.id, OLD)).toBe(true);

    await auth.api.changePassword({ body: { currentPassword: OLD, newPassword: NEW }, headers });
    expect(await opens(me.id, NEW)).toBe(true);
    const query = { disableCookieCache: true };
    expect((await auth.api.getSession({ headers: other, query }))?.user ?? null).toBeNull();
    expect((await auth.api.getSession({ headers, query }))?.user.id).toBe(me.userId);
  });

  it('an emailed reset link works once and expires', async () => {
    const { auth } = await load();
    const me = await register('email');
    const link = async () => {
      await auth.api.requestPasswordReset({ body: { email: me.id } });
      return new URL(sent.get(me.id)!).pathname.split('/').pop()!;
    };
    const first = await link();
    await auth.api.resetPassword({ body: { token: first, newPassword: NEW } });
    await expect(auth.api.resetPassword({ body: { token: first, newPassword: 'Another-Passw0rd-3' } })).rejects.toThrow();

    const second = await link();
    await admin.query(`UPDATE ba_verification SET "expiresAt" = now() - interval '1 second' WHERE identifier = $1`, [`reset-password:${second}`]);
    await expect(auth.api.resetPassword({ body: { token: second, newPassword: 'Another-Passw0rd-3' } })).rejects.toThrow();
    expect(await opens(me.id, NEW)).toBe(true);
  });

  it('limits guessing the current password, and texting one number from many places', async () => {
    const { actions } = await load();
    const { reauthenticate } = await import('../session-security');
    const me = await register('phone');
    vi.stubEnv('REDIS_URL', 'redis://stand-in');
    vi.stubEnv('BETTER_AUTH_SECRET', 'test-only-secret-at-least-32-characters-long'); // the sudo cookie is signed with it
    try {
      expect((await reauthenticate(OLD)).error).toBeNull();
      blocked.add(`ratelimit:password-signin:reauth:${me.userId}`);
      expect((await reauthenticate(OLD)).error?.code).toBe('RATE_LIMITED');

      const phone = newPhone();
      blocked.add(`ratelimit:otp-request:${phone.slice(-9)}`);
      expect((await actions.requestOtpAction(phone)).success).toBe(false);
      expect(sent.has(phone)).toBe(false);
    } finally {
      blocked.clear();
      vi.unstubAllEnvs();
    }
  });

  it('a stale session cannot attach a new phone number to the account', async () => {
    const { auth } = await load();
    const me = await register('email');
    await ageSessions(me.userId);
    await signIn(me.id);
    await ageSessions(me.userId);
    const attacker = newPhone();
    await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: attacker } });
    await expect(
      auth.api.verifyPhoneNumber({ body: { phoneNumber: attacker, code: sent.get(attacker)!, updatePhoneNumber: true }, headers: cookieHeaders() }),
    ).rejects.toThrow(/sign in again/i);
    const { rows } = await admin.query('SELECT "phoneNumber" FROM ba_user WHERE id = $1::uuid', [me.userId]);
    expect(rows[0].phoneNumber).toBeNull();

    // a sign-in made moments ago may, with the password
    await signIn(me.id);
    await auth.api.verifyPhoneNumber({ body: { phoneNumber: attacker, code: sent.get(attacker)!, updatePhoneNumber: true, currentPassword: OLD }, headers: cookieHeaders() });
  });

  it('a stale session cannot move the email of an account whose email is not verified', async () => {
    const { auth } = await load();
    const me = await register('phone');
    await ageSessions(me.userId);
    await signIn(me.id);
    await ageSessions(me.userId);
    await expect(auth.api.changeEmail({ body: { newEmail: newEmail() }, headers: cookieHeaders() })).rejects.toThrow(/reauth_required/);
  });

  it('a session cannot read the tokens of the account’s other sessions', async () => {
    const { auth } = await load();
    const me = await register('email');
    await signIn(me.id);
    const res = await auth.handler(new Request('http://localhost:3000/api/auth/list-sessions', { headers: cookieHeaders() }));
    expect(res.status).toBe(400);
  });

  it('open email-and-password sign-up is closed to HTTP callers', async () => {
    const { auth } = await load();
    const email = newEmail();
    const res = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ email, password: OLD, name: 'Squatter' }),
      }),
    );
    expect(res.status).toBe(400);
    expect((await admin.query('SELECT 1 FROM ba_user WHERE email = $1', [email])).rowCount).toBe(0);
  });

  /** A request as the app (bearer) or a browser (cookie) makes it, through the real handler and every hook. */
  async function http(path: string, body: unknown, extra: Record<string, string>) {
    const { auth } = await load();
    const ip = `10.${randomInt(250)}.${randomInt(250)}.${randomInt(250)}`; // Better Auth's own in-memory limiter is per IP
    const res = await auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { origin: 'http://localhost:3000', 'x-forwarded-for': ip, 'content-type': 'application/json', ...extra },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: res.status, json: (await res.json().catch(() => null)) as { message?: string } | null };
  }
  const bearer = async () => {
    const { auth } = await load();
    const session = await auth.api.getSession({ headers: cookieHeaders() });
    return { authorization: `Bearer ${session!.session.token}` };
  };
  const phoneOf = async (userId: string) => (await admin.query('SELECT "phoneNumber" FROM ba_user WHERE id = $1::uuid', [userId])).rows[0].phoneNumber;

  it('a stale bearer token cannot attach a phone or move an unverified email; a fresh one can', async () => {
    const { auth } = await load();
    const me = await register('email');
    const token = await bearer();
    await ageSessions(me.userId);
    const phone = newPhone();
    await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
    const body = { phoneNumber: phone, code: sent.get(phone), updatePhoneNumber: true };
    expect((await http('/phone-number/verify', body, token)).status).toBe(403);
    expect(await phoneOf(me.userId)).toBeNull();

    const other = await register('phone');
    const otherToken = await bearer();
    await ageSessions(other.userId);
    const target = newEmail();
    expect((await http('/change-email', { newEmail: target }, otherToken)).json?.message).toBe('reauth_required');
    expect(sent.has(target)).toBe(false);

    await signIn(me.id);
    expect((await http('/phone-number/verify', { ...body, currentPassword: OLD }, await bearer())).status).toBe(200);
    expect(await phoneOf(me.userId)).toBe(phone);
    await signIn(other.id);
    expect((await http('/change-email', { newEmail: target, currentPassword: OLD }, await bearer())).status).toBe(200);
  });

  it('a revoked session is refused at once, even with its cached cookie', async () => {
    const { auth } = await load();
    const me = await register('email');
    await signIn(me.id);
    const cookie = { cookie: cookieHeaders().get('cookie')! };
    expect(await auth.api.getSession({ headers: cookieHeaders() })).not.toBeNull();
    await admin.query('DELETE FROM ba_session WHERE "userId" = $1::uuid', [me.userId]);

    expect(await auth.api.getSession({ headers: cookieHeaders() })).toBeNull();
    expect((await http('/update-user', { name: 'After Revocation' }, cookie)).status).toBe(401);
    expect((await http('/token', undefined, cookie)).status).toBe(401);
    expect((await http('/list-accounts', undefined, cookie)).status).toBe(401);
  });

  it('a session cannot be used to guess the password without limit', async () => {
    const me = await register('email');
    await signIn(me.id);
    const cookie = { cookie: cookieHeaders().get('cookie')! };
    expect((await http('/verify-password', { password: OLD }, cookie)).json?.message).toBe('not_available');

    blocked.add(`ratelimit:password-signin:change:${me.userId}`);
    try {
      const res = await http('/change-password', { currentPassword: OLD, newPassword: NEW }, cookie);
      expect(res.status).toBe(429);
      expect((await http('/change-password', { currentPassword: OLD, newPassword: NEW }, await bearer())).status).toBe(429);
    } finally {
      blocked.clear();
    }
    expect(await opens(me.id, OLD)).toBe(true);
  });
});
