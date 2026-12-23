/**
 * A sign-in method cannot be removed over HTTP, and a phone number or unproven email changes only with the current password or a
 * code to what the account already has (security fixes 2026-12-23). What sits next to both still works: Google sign-in and linking,
 * password change, and refusal of signed-out sessions. Real Better Auth and database; Google's token endpoint and the SMS
 * and email transports are stand-ins.
 */

import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';

import { hasDatabase } from './db-harness';

const { sent, hits } = vi.hoisted(() => {
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  return { sent: new Map<string, string>(), hits: new Map<string, number>() };
});
// an in-memory stand-in that honours each window's limit
vi.mock('../redis', async (original) => ({
  ...(await original<typeof import('../redis')>()),
  slidingWindowAllow: async (key: string, limit: number) => {
    hits.set(key, (hits.get(key) ?? 0) + 1);
    return hits.get(key)! <= limit;
  },
}));
vi.mock('../sms', () => ({ sendAuthOtpSms: async (to: string, body: string) => void sent.set(to, body.match(/\d{6}/)![0]) }));
vi.mock('../email', () => {
  const noop = async () => {};
  return {
    sendAuthOtpEmail: async (to: string, otp: string) => void sent.set(to, otp),
    sendPasswordResetEmail: noop,
    sendVerifyEmailLink: async (to: string, url: string) => void sent.set(to, url),
    sendEmailChangeConfirmation: noop,
    sendEmailChangedNotice: noop,
    sendPasswordChangedEmail: noop,
    sendWelcomeEmail: noop,
  };
});

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'Original-Passw0rd';

let admin: Client;
const emails: string[] = [];
const phones: string[] = [];
const newEmail = () => {
  const e = `cred-${randomUUID().slice(0, 12)}@example.test`;
  emails.push(e);
  return e;
};

/** A browser or the app: keeps cookies, or sends a bearer token. */
async function call(path: string, init: { body?: unknown; cookies?: Map<string, string>; token?: string } = {}) {
  const { auth } = await import('../auth-server');
  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: {
        origin: ORIGIN,
        'x-forwarded-for': `10.${randomInt(1, 250)}.${randomInt(1, 250)}.${randomInt(1, 250)}`,
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.cookies?.size ? { cookie: [...init.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(';');
    const at = pair!.indexOf('=');
    init.cookies?.set(pair!.slice(0, at), pair!.slice(at + 1));
  }
  return { status: res.status, headers: res.headers, body: (await res.json().catch(() => null)) as Record<string, any> | null };
}

/** The whole redirect flow, as the web and the app run it; only Google's token endpoint is faked. */
async function google(email: string, subject: string) {
  const cookies = new Map<string, string>();
  const start = await call('/sign-in/social', { body: { provider: 'google', callbackURL: '/' }, cookies });
  const state = new URL(start.body!.url).searchParams.get('state')!;
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const idToken = `${part({ alg: 'RS256' })}.${part({ sub: subject, email, email_verified: true, name: 'Test Person' })}.c2ln`;
  vi.stubGlobal('fetch', async (input: unknown) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://oauth2.googleapis.com/token')) throw new Error(`unexpected request to ${url}`);
    return Response.json({ access_token: 'test-access-token', id_token: idToken, token_type: 'Bearer', expires_in: 3600 });
  });
  try {
    await call(`/callback/google?code=test-code&state=${encodeURIComponent(state)}`, { cookies });
  } finally {
    vi.unstubAllGlobals();
  }
  const session = await call('/get-session', { cookies });
  return { cookies, userId: session.body?.user?.id as string | undefined };
}

async function register() {
  const email = newEmail();
  await call('/email-otp/send-verification-otp', { body: { email, type: 'sign-in' } });
  const signedIn = await call('/sign-in/email-otp', { body: { email, otp: sent.get(email) } });
  const userId = signedIn.body!.user.id as string;
  const { setUserPassword } = await import('@Gezalink/auth/admin');
  await setUserPassword(userId, PASSWORD);
  return { email, userId };
}

/** A password sign-in, as both a cookie jar and a bearer token. */
async function signIn(email: string, password = PASSWORD) {
  const cookies = new Map<string, string>();
  const res = await call('/sign-in/email', { body: { email, password }, cookies });
  return { status: res.status, cookies, token: res.body?.token as string };
}

const newPhone = () => {
  const p = `+2519${String(randomInt(10_000_000, 99_999_999))}`;
  phones.push(p);
  return p;
};

/** A phone sign-up that stopped after the SMS code: an account with no password. */
async function byPhone() {
  const phone = newPhone();
  await call('/phone-number/send-otp', { body: { phoneNumber: phone } });
  const res = await call('/phone-number/verify', { body: { phoneNumber: phone, code: sent.get(phone) } });
  return { phone, token: res.body!.token as string, userId: res.body!.user.id as string };
}

/** Ask for the SMS code to `phone`, then attach it to the signed-in account with whatever proof is given. */
async function attach(phone: string, auth: { cookies?: Map<string, string>; token?: string }, proof: object = {}, code?: string) {
  if (!code) await call('/phone-number/send-otp', { body: { phoneNumber: phone }, ...auth });
  return call('/phone-number/verify', { body: { phoneNumber: phone, code: code ?? sent.get(phone), updatePhoneNumber: true, ...proof }, ...auth });
}

const phoneOf = async (userId: string) =>
  (await admin.query<{ phoneNumber: string | null }>('SELECT "phoneNumber" FROM ba_user WHERE id = $1::uuid', [userId])).rows[0]!.phoneNumber;

const accountsOf = async (userId: string) =>
  (await admin.query<{ id: string; providerId: string; password: string | null }>(
    'SELECT id::text, "providerId", password FROM ba_account WHERE "userId" = $1::uuid ORDER BY "providerId"',
    [userId],
  )).rows;

beforeAll(async () => {
  if (!hasDatabase) return;
  process.env.BETTER_AUTH_URL = ORIGIN;
  admin = new Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  await admin.connect();
});

afterAll(async () => {
  if (!hasDatabase) return;
  const { rows } = await admin.query<{ id: string }>('SELECT id FROM ba_user WHERE email = ANY($1) OR "phoneNumber" = ANY($2)', [emails, phones]);
  const ids = rows.map((r) => r.id);
  await admin.query('SET session_replication_role = replica');
  for (const [table, column] of [['verifications', 'profile_id'], ['profiles', 'id'], ['ba_session', '"userId"'], ['ba_account', '"userId"'], ['ba_user', 'id']]) {
    await admin.query(`DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`, [ids]);
  }
  await admin.end();
});

describe.skipIf(!hasDatabase)('removing a sign-in method', () => {
  it.each(['cookie', 'bearer'] as const)('is refused to a %s session, for the password and for Google', async (kind) => {
    const me = await register();
    expect((await google(me.email, `sub-${me.userId}`)).userId).toBe(me.userId); // a real link to the same account
    const session = await signIn(me.email);
    const auth = kind === 'cookie' ? { cookies: session.cookies } : { token: session.token };
    const before = await accountsOf(me.userId);
    expect(before.map((a) => a.providerId)).toEqual(['credential', 'google']);

    for (const account of before) {
      for (const path of ['/unlink-account', '/unlink-account/']) {
        expect((await call(path, { body: { accountId: account.id }, ...auth })).status, `${path} ${account.providerId}`).not.toBe(200);
      }
    }
    expect(await accountsOf(me.userId)).toEqual(before);
  });

  it('has no HTTP door that sets a first password', async () => {
    const me = await register();
    const { token } = await signIn(me.email);
    expect((await call('/set-password', { body: { newPassword: 'Attacker-Passw0rd' }, token })).status).toBe(404);
    expect((await signIn(me.email)).status).toBe(200);
  });

  it('leaves Google sign-up and sign-in working', async () => {
    const email = newEmail();
    const subject = `sub-${randomUUID()}`;
    const first = await google(email, subject);
    expect(first.userId).toBeTruthy();
    expect((await accountsOf(first.userId!)).map((a) => a.providerId)).toEqual(['google']);
    expect((await google(email, subject)).userId).toBe(first.userId);
  });

  it.each(['cookie', 'bearer'] as const)('leaves a password change working for a %s session, with the current password only', async (kind) => {
    const me = await register();
    const session = await signIn(me.email);
    const auth = kind === 'cookie' ? { cookies: session.cookies } : { token: session.token };
    const change = (currentPassword: string) => call('/change-password', { body: { currentPassword, newPassword: 'Changed-Passw0rd' }, ...auth });
    expect((await change('Wrong-Passw0rd')).status).not.toBe(200);
    expect((await signIn(me.email)).status).toBe(200);
    expect((await change(PASSWORD)).status).toBe(200);
    expect((await signIn(me.email)).status).toBe(401);
    expect((await signIn(me.email, 'Changed-Passw0rd')).status).toBe(200);
  });

  it('refuses a signed-out session and no session', async () => {
    const me = await register();
    const { token } = await signIn(me.email);
    const [credential] = await accountsOf(me.userId);
    await call('/sign-out', { body: {}, token });
    for (const auth of [{ token }, {}]) {
      expect((await call('/change-password', { body: { currentPassword: PASSWORD, newPassword: 'Changed-Passw0rd' }, ...auth })).status).toBe(401);
      expect((await call('/unlink-account', { body: { accountId: credential!.id }, ...auth })).status).not.toBe(200);
    }
    expect((await signIn(me.email)).status).toBe(200);
  });
});

describe.skipIf(!hasDatabase)('changing the phone number or sign-in email', () => {
  it.each(['cookie', 'bearer'] as const)('takes the current password from a %s session, and confirming the same number takes none', async (kind) => {
    const me = await register();
    const session = await signIn(me.email);
    const auth = kind === 'cookie' ? { cookies: session.cookies } : { token: session.token };
    const phone = newPhone();
    expect((await attach(phone, auth)).body?.code).toBe('password_required');
    const code = sent.get(phone);
    expect((await attach(phone, auth, { currentPassword: 'Wrong-Passw0rd' }, code)).body?.code).toBe('invalid_password');
    expect(await phoneOf(me.userId)).toBeNull();
    // the refusals did not spend the SMS code
    expect((await attach(phone, auth, { currentPassword: PASSWORD }, code)).status).toBe(200);
    expect(await phoneOf(me.userId)).toBe(phone);
    expect((await attach(phone, auth)).status).not.toBe(403);
  });

  it('counts password guesses per account', async () => {
    const me = await register();
    const { token } = await signIn(me.email);
    const phone = newPhone();
    await call('/phone-number/send-otp', { body: { phoneNumber: phone } });
    const answers: unknown[] = [];
    for (let i = 0; i < 12; i++) answers.push((await attach(phone, { token }, { currentPassword: `guess-${i}-xx` }, sent.get(phone))).body?.code);
    expect(answers.at(-1)).toBe('rate_limited');
    expect((await attach(phone, { token }, { currentPassword: PASSWORD }, sent.get(phone))).body?.code).toBe('rate_limited');
  });

  it('takes a code sent to the Google address for an account with no password', async () => {
    const email = newEmail();
    const me = await google(email, `sub-${randomUUID()}`);
    const auth = { cookies: me.cookies };
    const phone = newPhone();
    expect((await attach(phone, auth)).body?.code).toBe('code_required');
    const smsCode = sent.get(phone)!;

    expect((await call('/identity-proof/send-code', { body: {}, ...auth })).body?.channel).toBe('email');
    const proof = sent.get(email)!;
    const wrong = proof === '000000' ? '111111' : '000000';
    expect((await attach(phone, auth, { identityCode: wrong }, smsCode)).body?.code).toBe('invalid_code');
    // a mistyped SMS code must not cost the person the confirmation code
    const badSms = smsCode === '000000' ? '111111' : '000000';
    expect((await attach(phone, auth, { identityCode: proof }, badSms)).status).not.toBe(200);
    expect((await attach(phone, auth, { identityCode: proof }, smsCode)).status).toBe(200);
    expect(await phoneOf(me.userId!)).toBe(phone);

    // spent once the change went through
    expect((await attach(newPhone(), auth, { identityCode: proof })).body?.code).toBe('invalid_code');
  });

  it('kills the code after three wrong tries, and never honours another account’s code', async () => {
    const first = newEmail();
    const second = newEmail();
    const a = await google(first, `sub-${randomUUID()}`);
    const b = await google(second, `sub-${randomUUID()}`);
    await call('/identity-proof/send-code', { body: {}, cookies: a.cookies });
    await call('/identity-proof/send-code', { body: {}, cookies: b.cookies });
    const phone = newPhone();
    await call('/phone-number/send-otp', { body: { phoneNumber: phone } });
    const sms = sent.get(phone)!;
    const mine = sent.get(first)!;
    if (sent.get(second) !== mine) {
      expect((await attach(phone, { cookies: b.cookies }, { identityCode: mine }, sms)).body?.code).toBe('invalid_code');
    }
    const wrong = mine === '000000' ? '111111' : '000000';
    for (let i = 0; i < 3; i++) await attach(phone, { cookies: a.cookies }, { identityCode: wrong }, sms);
    expect((await attach(phone, { cookies: a.cookies }, { identityCode: mine }, sms)).body?.code).toBe('invalid_code');
    expect(await phoneOf(a.userId!)).toBeNull();
  });

  it('texts the existing number when a passwordless phone account adds an email, and caps the codes', async () => {
    const me = await byPhone();
    const mine = newEmail();
    const change = (proof: object) => call('/change-email', { body: { newEmail: mine, ...proof }, token: me.token });
    expect((await change({})).body?.code).toBe('code_required');
    sent.delete(me.phone);
    expect((await call('/identity-proof/send-code', { body: {}, token: me.token })).body?.channel).toBe('phone');
    expect(sent.has(mine)).toBe(false);
    expect((await change({ identityCode: sent.get(me.phone) })).status).toBe(200);
    expect(sent.get(mine)).toContain('http');

    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await call('/identity-proof/send-code', { body: {}, token: me.token })).status);
    expect(statuses.at(-1)).toBe(429);
  });

  it('gives no code to a signed-out caller or to an account that has a password', async () => {
    expect((await call('/identity-proof/send-code', { body: {} })).status).toBe(401);
    const me = await register();
    const { token } = await signIn(me.email);
    expect((await call('/identity-proof/send-code', { body: {}, token })).body?.code).toBe('password_required');
  });

  it('refuses to remove the phone number through a profile update', async () => {
    const me = await byPhone();
    for (const phoneNumber of [null, newPhone()]) {
      expect((await call('/update-user', { body: { phoneNumber }, token: me.token })).status).not.toBe(200);
    }
    expect(await phoneOf(me.userId)).toBe(me.phone);
    expect((await call('/update-user', { body: { name: 'New Name' }, token: me.token })).status).toBe(200);
  });
});
