/**
 * The app's first-password route (security fix 2026-12-22): only right after signing in, only for an account with no password.
 * Real server, real Better Auth, real database; only the SMS and email transports are stand-ins.
 */

import { randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';

const { sent } = vi.hoisted(() => ({ sent: new Map<string, string>() }));
vi.mock('../../../../packages/api/src/sms', () => ({
  sendAuthOtpSms: async (to: string, body: string) => void sent.set(to, body.match(/\d{6}/)![0]),
}));

const hasDatabase = Boolean(process.env.DATABASE_URL);
let admin: Client;
const phones: string[] = [];

async function setup() {
  const { auth } = await import('@Gezalink/api/auth-server');
  const { build } = await import('../server.ts');
  const app = build();
  await app.ready();
  const phone = `+2519${String(randomInt(10_000_000, 99_999_999))}`;
  phones.push(phone);
  await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
  const { token, user } = (await auth.api.verifyPhoneNumber({ body: { phoneNumber: phone, code: sent.get(phone)! } })) as {
    token: string;
    user: { id: string };
  };
  const setPassword = (password: string, bearer: string | null = token) =>
    app.inject({
      method: 'POST',
      url: '/v1/account/set-initial-password',
      headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
      payload: { password },
    });
  return { app, auth, phone, userId: user.id, setPassword };
}

const addGoogle = (userId: string) =>
  admin.query(
    `INSERT INTO ba_account (id, "accountId", "providerId", "userId", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), gen_random_uuid()::text, 'google', $1::uuid, now(), now())`,
    [userId],
  );

const accountsOf = async (userId: string) =>
  (
    await admin.query<{ id: string; providerId: string; password: string | null }>(
      'SELECT id::text, "providerId", password FROM ba_account WHERE "userId" = $1::uuid ORDER BY "providerId"',
      [userId],
    )
  ).rows;

describe.skipIf(!hasDatabase)('POST /v1/account/set-initial-password', () => {
  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    await admin.connect();
  });

  afterAll(async () => {
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM ba_user WHERE "phoneNumber" = ANY($1)', [phones]);
    const ids = rows.map((r) => r.id);
    await admin.query('SET session_replication_role = replica');
    for (const [table, column] of [['verifications', 'profile_id'], ['profiles', 'id'], ['ba_session', '"userId"'], ['ba_account', '"userId"'], ['ba_user', 'id']]) {
      await admin.query(`DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`, [ids]);
    }
    await admin.end();
  });

  it('sets the first password right after sign-up, and only once', async () => {
    const me = await setup();
    expect((await me.setPassword('First-Passw0rd', null)).statusCode).toBe(401);
    expect((await me.setPassword('First-Passw0rd')).statusCode).toBe(200);
    const again = await me.setPassword('Second-Passw0rd');
    expect(again.json().error).toBe('password_already_set');
    await expect(me.auth.api.signInPhoneNumber({ body: { phoneNumber: me.phone, password: 'First-Passw0rd' } })).resolves.toBeTruthy();
    await me.app.close();
  });

  // dec-23: the app sends the signed cookie value (`<token>.<signature>`), not the stored token. The route compared that with the stored
  // token, matched nothing and deleted every session, so a phone sign-up in the app ended signed out and lost the typed name.
  it('keeps the calling session when the app sends the signed token', async () => {
    const me = await setup();
    const { headers } = (await me.auth.api.signInPhoneNumber({
      body: { phoneNumber: me.phone, password: 'x' },
      returnHeaders: true,
    }).catch(async () => {
      await me.auth.api.sendPhoneNumberOTP({ body: { phoneNumber: me.phone } });
      return me.auth.api.verifyPhoneNumber({ body: { phoneNumber: me.phone, code: sent.get(me.phone)! }, returnHeaders: true });
    })) as { headers: Headers };
    const signed = /session_token=([^;]+)/.exec(headers.get('set-cookie') ?? '')![1]!;
    expect(decodeURIComponent(signed)).toContain('.');

    expect((await me.setPassword('First-Passw0rd', signed)).statusCode).toBe(200);
    const after = await me.app.inject({ method: 'GET', url: '/v1/auth/get-session', headers: { authorization: `Bearer ${signed}` } });
    expect(after.json()?.user?.id).toBe(me.userId);
    // the other session (the one `setup` minted) is still dropped
    expect((await admin.query('SELECT 1 FROM ba_session WHERE "userId" = $1::uuid', [me.userId])).rowCount).toBe(1);
    await me.app.close();
  });

  it('refuses an older session on a passwordless account', async () => {
    const me = await setup();
    await admin.query(`UPDATE ba_session SET "createdAt" = now() - interval '1 hour' WHERE "userId" = $1::uuid`, [me.userId]);
    const res = await me.setPassword('First-Passw0rd');
    expect(res.json().error).toBe('reauth_required');
    expect((await admin.query('SELECT 1 FROM ba_account WHERE "userId" = $1::uuid AND "providerId" = $2', [me.userId, 'credential'])).rowCount).toBe(0);
    await me.app.close();
  });

  // Account takeover (pre-staging review 2026-12-22): remove the password with `/unlink-account`, then set a "first" one here.
  it('a session cannot remove the password and then set a new one without knowing it', async () => {
    const me = await setup();
    expect((await me.setPassword('Owner-Passw0rd')).statusCode).toBe(200);
    await addGoogle(me.userId); // a second sign-in method: Better Auth then allows either one to be unlinked
    const { token } = (await me.auth.api.signInPhoneNumber({ body: { phoneNumber: me.phone, password: 'Owner-Passw0rd' } })) as { token: string };
    const before = await accountsOf(me.userId);
    const credential = before.find((a) => a.providerId === 'credential')!;

    for (const url of ['/v1/auth/unlink-account', '/v1/auth/unlink-account/', '/v1/auth/unlink-account?x=1']) {
      const unlinked = await me.app.inject({
        method: 'POST',
        url,
        headers: { authorization: `Bearer ${token}`, origin: 'http://localhost:4000' },
        payload: { accountId: credential.id },
      });
      expect(unlinked.statusCode, url).not.toBe(200);
    }
    expect(await accountsOf(me.userId)).toEqual(before);

    const replaced = await me.setPassword('Attacker-Passw0rd', token);
    expect(replaced.json().error).toBe('password_already_set');
    await expect(me.auth.api.signInPhoneNumber({ body: { phoneNumber: me.phone, password: 'Attacker-Passw0rd' } })).rejects.toThrow();
    await expect(me.auth.api.signInPhoneNumber({ body: { phoneNumber: me.phone, password: 'Owner-Passw0rd' } })).resolves.toBeTruthy();
    await me.app.close();
  });

  // A password made here could then be shown as "the current password" to change the phone number (identity-proof.ts).
  it('refuses an account that has Google or a proven email: those set a password through the email', async () => {
    const me = await setup();
    await addGoogle(me.userId);
    expect((await me.setPassword('First-Passw0rd')).statusCode).toBe(403);
    expect((await accountsOf(me.userId)).map((a) => a.providerId)).toEqual(['google']);

    const other = await setup();
    await admin.query(`UPDATE ba_user SET email = $2, "emailVerified" = true WHERE id = $1::uuid`, [other.userId, `p-${other.userId}@example.test`]);
    expect((await other.setPassword('First-Passw0rd')).statusCode).toBe(403);
    expect(await accountsOf(other.userId)).toEqual([]);
    await me.app.close();
    await other.app.close();
  });

  it('refuses a revoked or made-up session', async () => {
    const me = await setup();
    expect((await me.setPassword('First-Passw0rd', 'not-a-real-token')).statusCode).toBe(401);
    await admin.query('DELETE FROM ba_session WHERE "userId" = $1::uuid', [me.userId]);
    expect((await me.setPassword('First-Passw0rd')).statusCode).toBe(401);
    expect(await accountsOf(me.userId)).toEqual([]);
    await me.app.close();
  });
});
