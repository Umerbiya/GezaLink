/**
 * Remaining authentication risks (pre-staging review 2026-12-22, `docs/qa/pre-staging-security-review.md`).
 *
 * Every case states the SECURE behaviour. The ones marked `it.fails` are open: the assertion fails today. When a fix lands, vitest
 * reports the case as unexpectedly passing; change it to `it`. The plain `it` cases already hold and guard what must stay true.
 */

import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';

import { hasDatabase } from './db-harness';

const { jar, sent, redis, noticed } = vi.hoisted(() => ({
  noticed: [] as string[],
  jar: new Map<string, string>(),
  sent: new Map<string, string>(),
  // 'counting': an in-memory stand-in that honours each window's limit. 'real': the real module (used to take Redis away).
  redis: { mode: 'counting' as 'counting' | 'real', hits: new Map<string, number>(), ip: '10.0.0.1' },
}));

vi.mock('../redis', async (original) => {
  const real = await original<typeof import('../redis')>();
  return {
    ...real,
    slidingWindowAllow: async (key: string, limit: number, windowMs: number, opts?: { failClosed?: boolean }) => {
      if (redis.mode === 'real') return real.slidingWindowAllow(key, limit, windowMs, opts);
      const n = (redis.hits.get(key) ?? 0) + 1;
      redis.hits.set(key, n);
      return n <= limit;
    },
  };
});
vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': redis.ip,
      ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') } : {}),
    }),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void (value ? jar.set(name, value) : jar.delete(name)),
    delete: (name: string) => void jar.delete(name),
  }),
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
    sendPasswordChangedEmail: async (to: string) => void noticed.push(to),
    sendWelcomeEmail: noop,
  };
});

const OLD = 'Original-Passw0rd';

let admin: Client;
const emails: string[] = [];
const phones: string[] = [];

const newPhone = () => {
  const p = `+2519${String(randomInt(10_000_000, 99_999_999))}`;
  phones.push(p);
  return p;
};
const newEmail = () => {
  const e = `risk-${randomUUID().slice(0, 12)}@example.test`;
  emails.push(e);
  return e;
};
const randomIp = () => `10.${randomInt(1, 250)}.${randomInt(1, 250)}.${randomInt(1, 250)}`;

async function load() {
  return { actions: await import('../public/auth'), auth: (await import('../auth-server')).auth };
}

/** A request the way the app makes one: JSON, and the session token as a bearer header. */
async function post(path: string, body: unknown, token?: string) {
  const { auth } = await load();
  const res = await auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        'x-forwarded-for': randomIp(),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> | null };
}

/** Signs in (or up) by SMS code. */
async function byCode(phone: string) {
  await post('/phone-number/send-otp', { phoneNumber: phone });
  return post('/phone-number/verify', { phoneNumber: phone, code: sent.get(phone) });
}

async function registerWithPassword(channel: 'phone' | 'email') {
  const { actions } = await load();
  jar.clear();
  const id = channel === 'phone' ? newPhone() : newEmail();
  if (channel === 'phone') await actions.startPhoneRegistration(id);
  else await actions.startEmailRegistration(id);
  const verified = channel === 'phone' ? await actions.verifyOtpAction(id, sent.get(id)!) : await actions.verifyEmailRegistrationOtp(id, sent.get(id)!);
  const userId = verified.user!.id;
  await actions.completeRegistration(userId, { fullName: 'Test Person', password: OLD });
  jar.clear();
  return { id, userId };
}

const tokenFor = async (channel: 'phone' | 'email', id: string) => {
  const res =
    channel === 'phone'
      ? await post('/sign-in/phone-number', { phoneNumber: id, password: OLD })
      : await post('/sign-in/email', { email: id, password: OLD });
  return res.body!.token as string;
};

const rows = async <T extends object>(sql: string, params: unknown[]) => (await admin.query<T>(sql, params)).rows;

async function addGoogle(userId: string) {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO ba_account (id, "accountId", "providerId", "userId", "accessToken", "createdAt", "updatedAt")
     VALUES ($1::uuid, $2, 'google', $3::uuid, 'test-google-access-token', now(), now())`,
    [id, `google-${id}`, userId],
  );
}

describe.skipIf(!hasDatabase)('remaining authentication risks', () => {
  beforeAll(async () => {
    process.env.BETTER_AUTH_URL = 'http://localhost:3000';
    admin = new Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    await admin.connect();
  });

  beforeEach(() => {
    jar.clear();
    redis.mode = 'counting';
    redis.hits.clear();
    redis.ip = randomIp();
  });

  afterAll(async () => {
    const found = await rows<{ id: string }>('SELECT id FROM ba_user WHERE email = ANY($1) OR "phoneNumber" = ANY($2)', [emails, phones]);
    const ids = found.map((r) => r.id);
    await admin.query('SET session_replication_role = replica');
    for (const [table, column] of [['verifications', 'profile_id'], ['profiles', 'id'], ['ba_session', '"userId"'], ['ba_account', '"userId"'], ['ba_user', 'id']]) {
      await admin.query(`DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`, [ids]);
    }
    await admin.end();
  });

  describe('a reassigned phone number', () => {
    const longAgo = (userId: string) =>
      admin.query(`UPDATE ba_user SET "lastSignInAt" = now() - interval '400 days', "createdAt" = now() - interval '800 days' WHERE id = $1::uuid`, [userId]);

    it.fails('OPEN: its new holder does not get the old account by a sign-in code', async () => {
      const before = await registerWithPassword('phone');
      await longAgo(before.userId);
      const after = await byCode(before.id);
      expect(after.body?.user?.id).not.toBe(before.userId);
    });

    it.fails('OPEN: its new holder cannot set the password of the old account', async () => {
      const before = await registerWithPassword('phone');
      await longAgo(before.userId);
      await post('/phone-number/request-password-reset', { phoneNumber: before.id });
      const reset = await post('/phone-number/reset-password', { phoneNumber: before.id, otp: sent.get(before.id), newPassword: 'New-Holder-Passw0rd' });
      expect(reset.status).not.toBe(200);
    });

    it.fails('OPEN: a number its owner moved away from can be registered by someone else', async () => {
      const owner = await registerWithPassword('phone');
      const next = newPhone();
      const token = await tokenFor('phone', owner.id);
      await post('/phone-number/send-otp', { phoneNumber: next }, token);
      expect((await post('/phone-number/verify', { phoneNumber: next, code: sent.get(next), updatePhoneNumber: true }, token)).status).toBe(200);
      // the login row still carries the old number's synthetic address, so creating the new holder's account collides
      expect((await byCode(owner.id)).status).toBe(200);
    });
  });

  describe('a session alone', () => {
    it('cannot unlink the password, after which the app may have set a new one without the old', async () => {
      const me = await registerWithPassword('email');
      await addGoogle(me.userId);
      const token = await tokenFor('email', me.id);
      const [credential] = await rows<{ id: string }>(`SELECT id::text FROM ba_account WHERE "userId" = $1::uuid AND "providerId" = 'credential'`, [me.userId]);
      expect((await post('/unlink-account', { accountId: credential!.id }, token)).status).not.toBe(200);
      const { hasCredential } = await import('@Gezalink/auth/admin');
      expect(await hasCredential(me.userId)).toBe(true); // the condition the first-password route checks
    });

    it('cannot unlink Google', async () => {
      const me = await registerWithPassword('email');
      await addGoogle(me.userId);
      const token = await tokenFor('email', me.id);
      const [google] = await rows<{ id: string }>(`SELECT id::text FROM ba_account WHERE "userId" = $1::uuid AND "providerId" = 'google'`, [me.userId]);
      expect((await post('/unlink-account', { accountId: google!.id }, token)).status).not.toBe(200);
    });

    it.fails('OPEN: cannot read the account’s Google access token', async () => {
      const me = await registerWithPassword('email');
      await addGoogle(me.userId);
      const token = await tokenFor('email', me.id);
      const [google] = await rows<{ id: string }>(`SELECT id::text FROM ba_account WHERE "userId" = $1::uuid AND "providerId" = 'google'`, [me.userId]);
      const res = await post('/get-access-token', { accountId: google!.id }, token);
      expect(res.body?.accessToken ?? null).toBeNull();
    });

    it('cannot move a phone account to another number without the password or a code to the old number', async () => {
      const me = await registerWithPassword('phone');
      const token = await tokenFor('phone', me.id);
      const attacker = newPhone();
      await post('/phone-number/send-otp', { phoneNumber: attacker }, token);
      const moved = await post('/phone-number/verify', { phoneNumber: attacker, code: sent.get(attacker), updatePhoneNumber: true }, token);
      expect(moved.status).not.toBe(200);
    });
  });

  // The same end result as the closed `/unlink-account` chain, by another door: move the account's contact, then "forget" the password.
  describe('a fresh session and account recovery', () => {
    it('cannot replace an email account’s password by attaching its own number', async () => {
      const me = await registerWithPassword('email');
      const token = await tokenFor('email', me.id);
      const mine = newPhone();
      await post('/phone-number/send-otp', { phoneNumber: mine }, token);
      const code = sent.get(mine);
      expect((await post('/phone-number/verify', { phoneNumber: mine, code, updatePhoneNumber: true }, token)).body?.code).toBe('password_required');
      const guessed = await post('/phone-number/verify', { phoneNumber: mine, code, updatePhoneNumber: true, currentPassword: 'A-Guess-123' }, token);
      expect(guessed.body?.code).toBe('invalid_password');
      sent.delete(mine);
      await post('/phone-number/request-password-reset', { phoneNumber: mine });
      expect(sent.has(mine)).toBe(false); // the number is on no account, so there is nothing to reset
      expect((await post('/sign-in/email', { email: me.id, password: OLD })).status).toBe(200);
    });

    it('cannot replace a phone account’s password by moving it to its own email', async () => {
      const me = await registerWithPassword('phone');
      const token = await tokenFor('phone', me.id);
      const mine = newEmail();
      expect((await post('/change-email', { newEmail: mine }, token)).body?.code).toBe('password_required');
      expect((await post('/change-email', { newEmail: mine, currentPassword: 'A-Guess-123' }, token)).body?.code).toBe('invalid_password');
      expect(sent.has(mine)).toBe(false); // no link went out
      expect((await post('/sign-in/phone-number', { phoneNumber: me.id, password: OLD })).status).toBe(200);
    });
  });

  describe('telling the owner', () => {
    it.fails('OPEN: a changed password is announced to the account’s address', async () => {
      const me = await registerWithPassword('email');
      const token = await tokenFor('email', me.id);
      noticed.length = 0;
      expect((await post('/change-password', { currentPassword: OLD, newPassword: 'Changed-Passw0rd-9' }, token)).status).toBe(200);
      expect(noticed).toContain(me.id);
    });
  });

  describe('when Redis cannot be asked', () => {
    async function withoutRedis(run: () => Promise<void>) {
      const { __resetRedisForTests } = await vi.importActual<typeof import('../redis')>('../redis');
      const url = process.env.REDIS_URL;
      process.env.REDIS_URL = 'redis://127.0.0.1:1';
      redis.mode = 'real';
      __resetRedisForTests();
      try {
        await run();
      } finally {
        if (url === undefined) delete process.env.REDIS_URL;
        else process.env.REDIS_URL = url;
        __resetRedisForTests();
      }
    }

    it.fails('OPEN: web password sign-in still limits guesses', async () => {
      const me = await registerWithPassword('email');
      const { actions } = await load();
      await withoutRedis(async () => {
        const codes: (string | undefined)[] = [];
        for (let i = 0; i < 25; i++) codes.push((await actions.signInWithPassword(me.id, `wrong-guess-${i}`)).code);
        expect(codes).toContain('rate_limited');
      });
    }, 60_000);

    it.fails('OPEN: the web code request still limits the texts it sends', async () => {
      const { actions } = await load();
      const phone = newPhone();
      await withoutRedis(async () => {
        const results: boolean[] = [];
        for (let i = 0; i < 6; i++) results.push((await actions.requestOtpAction(phone)).success);
        expect(results).toContain(false);
      });
    }, 60_000);

    it.fails('OPEN: the HTTP password route still limits guesses on one account from changing addresses', async () => {
      const { authRequestAllowed } = await import('../auth-limits');
      const email = newEmail();
      await withoutRedis(async () => {
        const results: boolean[] = [];
        for (let i = 0; i < 25; i++) results.push(await authRequestAllowed('/sign-in/email', { email }, randomIp()));
        expect(results).toContain(false);
      });
    }, 60_000);

    it('the HTTP routes refuse to send a text', async () => {
      const { authRequestAllowed } = await import('../auth-limits');
      await withoutRedis(async () => {
        expect(await authRequestAllowed('/phone-number/send-otp', { phoneNumber: newPhone() }, randomIp())).toBe(false);
      });
    }, 60_000);

    it('a code still dies after three wrong tries', async () => {
      const phone = newPhone();
      await withoutRedis(async () => {
        await post('/phone-number/send-otp', { phoneNumber: phone });
        const right = sent.get(phone)!;
        const wrong = right === '000000' ? '111111' : '000000';
        for (let i = 0; i < 3; i++) await post('/phone-number/verify', { phoneNumber: phone, code: wrong });
        expect((await post('/phone-number/verify', { phoneNumber: phone, code: right })).status).not.toBe(200);
      });
    }, 60_000);
  });

  describe('messages one caller can have sent', () => {
    it.fails('OPEN: web password reset is capped per caller, not only per number', async () => {
      const targets: string[] = [];
      for (let i = 0; i < 35; i++) {
        const phone = newPhone();
        await admin.query(
          `INSERT INTO ba_user (id, email, "emailVerified", name, "phoneNumber", "phoneNumberVerified", "createdAt", "updatedAt")
           VALUES (gen_random_uuid(), $1, false, 'Target', $2, true, now(), now())`,
          [`${phone.slice(1)}@phone.gezalink.invalid`, phone],
        );
        targets.push(phone);
      }
      sent.clear();
      const { actions } = await load();
      for (const phone of targets) await actions.startPasswordReset('phone', phone);
      expect(sent.size).toBeLessThanOrEqual(30);
    }, 60_000);

    it.fails('OPEN: web email registration is capped per caller', async () => {
      const { actions } = await load();
      sent.clear();
      for (let i = 0; i < 35; i++) await actions.startEmailRegistration(newEmail());
      expect(sent.size).toBeLessThanOrEqual(30);
    }, 60_000);

    it.fails('OPEN: web password sign-in caps one caller across many accounts', async () => {
      const { actions } = await load();
      const codes: (string | undefined)[] = [];
      for (let i = 0; i < 105; i++) codes.push((await actions.signInWithPassword(newEmail(), 'one-common-guess')).code);
      expect(codes).toContain('rate_limited');
    }, 60_000);

    it.fails('OPEN: a web code request counts against the daily limit of the number', async () => {
      const { actions } = await load();
      await actions.requestOtpAction(newPhone());
      expect([...redis.hits.keys()].some((k) => k.includes('otp-request-day'))).toBe(true);
    });

    it('the HTTP routes cap one caller', async () => {
      const { authRequestAllowed } = await import('../auth-limits');
      const results: boolean[] = [];
      for (let i = 0; i < 35; i++) results.push(await authRequestAllowed('/phone-number/send-otp', { phoneNumber: newPhone() }, '10.9.9.9'));
      expect(results.filter(Boolean)).toHaveLength(30);
    });

    it.fails('OPEN: a number outside Ethiopia keeps its country code when it is texted', async () => {
      const { normalizeMsisdn } = await import('@Gezalink/core-sdk');
      expect(normalizeMsisdn('+447911123456')).toBe('447911123456');
    });
  });

  describe('a staff account', () => {
    it.fails('OPEN: its mailbox alone does not replace its password', async () => {
      const me = await registerWithPassword('email');
      await admin.query(`UPDATE profiles SET role = 'admin' WHERE id = $1::uuid`, [me.userId]);
      await post('/email-otp/request-password-reset', { email: me.id });
      const reset = await post('/email-otp/reset-password', { email: me.id, otp: sent.get(me.id), password: 'From-The-Mailbox-1' });
      expect(reset.status).not.toBe(200);
    });

    it('still gets no session from a password alone', async () => {
      const me = await registerWithPassword('email');
      await admin.query(`UPDATE profiles SET role = 'admin' WHERE id = $1::uuid`, [me.userId]);
      expect((await post('/sign-in/email', { email: me.id, password: OLD })).status).toBe(403);
    });
  });

  describe('external sign-in', () => {
    it('a first code sign-in to an unproven email removes whatever was attached to it before', async () => {
      const email = newEmail();
      const id = randomUUID();
      await admin.query(
        `INSERT INTO ba_user (id, email, "emailVerified", name, "createdAt", "updatedAt") VALUES ($1::uuid, $2, false, 'Planted', now(), now())`,
        [id, email],
      );
      await addGoogle(id);
      await post('/email-otp/send-verification-otp', { email, type: 'sign-in' });
      expect((await post('/sign-in/email-otp', { email, otp: sent.get(email) })).status).toBe(200);
      expect(await rows('SELECT 1 FROM ba_account WHERE "userId" = $1::uuid', [id])).toHaveLength(0);
    });
  });
});
