/**
 * The app's Expo client asks for the session again whenever the server changes a session cookie. Sessions are read live (no cookie
 * cache), so every `get-session` rewrote the cache cookie and the app looped until the rate limit signed it out. Found on a phone in dec23 5.6.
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
const phone = `+2519${String(randomInt(10_000_000, 99_999_999))}`;

async function signedIn() {
  const { auth } = await import('@Gezalink/api/auth-server');
  const { build } = await import('../server.ts');
  const app = build();
  await app.ready();
  await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
  const { headers } = await auth.api.verifyPhoneNumber({ body: { phoneNumber: phone, code: sent.get(phone)! }, returnHeaders: true });
  const cookie = headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const getSession = (extra: Record<string, string>) =>
    app.inject({ method: 'GET', url: '/v1/auth/get-session', headers: { cookie, ...extra } });
  return { getSession };
}

const cookiesOf = (header: string | string[] | undefined) => [header ?? []].flat().join('\n');

describe.skipIf(!hasDatabase)('get-session from the app', () => {
  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    await admin.connect();
  });

  afterAll(async () => {
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM ba_user WHERE "phoneNumber" = $1', [phone]);
    const ids = rows.map((r) => r.id);
    await admin.query('SET session_replication_role = replica');
    for (const [table, column] of [['verifications', 'profile_id'], ['profiles', 'id'], ['ba_session', '"userId"'], ['ba_account', '"userId"'], ['ba_user', 'id']]) {
      await admin.query(`DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`, [ids]);
    }
    await admin.end();
  });

  it('does not rewrite the session cookie the app watches, and a browser still gets it', async () => {
    const { getSession } = await signedIn();

    const fromApp = await getSession({ 'expo-origin': 'gezalink://' });
    expect(fromApp.json().user.phoneNumber).toBe(phone);
    expect(cookiesOf(fromApp.headers['set-cookie'])).not.toContain('session_data=');

    const fromBrowser = await getSession({});
    expect(cookiesOf(fromBrowser.headers['set-cookie'])).toContain('session_data=');
  });
});
