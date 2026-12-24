/**
 * dec-23 2.1: a signed-in member verifies a phone number (the calls of /account/profile and of the app). The number must reach
 * `profiles.phone_number`, which is what Call and WhatsApp reveal. Real Better Auth and database; SMS and email are stand-ins.
 */
import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { createGezalinkAuth, ensurePhoneVerificationFor } from '@Gezalink/auth';

import { hasDatabase } from './db-harness';

const PASSWORD = 'Str0ng-Passw0rd!';
const codes = new Map<string, string>();
const auth = createGezalinkAuth({
  sendSms: async (to: string, body: string) => void codes.set(to, body.match(/\d{6}/)![0]),
  sendOtpEmail: async () => {},
  sendPasswordResetEmail: async () => {},
  sendVerificationEmail: async () => {},
} as never);

let admin: Client;
const madeIds: string[] = [];
const newPhone = () => `+2519${String(randomInt(10_000_000, 99_999_999))}`;

async function emailMember() {
  const res = await auth.api.signUpEmail({
    body: { email: `${randomUUID().slice(0, 12)}@example.test`, password: PASSWORD, name: 'Abebe Kebede' },
    returnHeaders: true,
  });
  const headers = new Headers({ cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') });
  madeIds.push(res.response.user.id);
  return { id: res.response.user.id, headers };
}

/** Send the code, then confirm it, as the profile page does. `code` overrides what was texted. */
async function verify(m: { headers: Headers }, phoneNumber: string, code?: string) {
  await auth.api.sendPhoneNumberOTP({ body: { phoneNumber } });
  return auth.api.verifyPhoneNumber({
    body: { phoneNumber, code: code ?? codes.get(phoneNumber)!, updatePhoneNumber: true, currentPassword: PASSWORD } as never,
    headers: m.headers,
  });
}

const profilePhone = async (id: string) =>
  (await admin.query('SELECT phone_number FROM profiles WHERE id = $1', [id])).rows[0]?.phone_number as string | null;

/** What the contact form saves and what `_reveal_phone` would then offer. */
async function offeredChannels(id: string) {
  await admin.query('BEGIN');
  try {
    await admin.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: id, role: 'authenticated' })]);
    await admin.query('SET LOCAL ROLE authenticated');
    await admin.query(`SELECT public._set_my_contact_preferences(ARRAY['phone','whatsapp'], NULL)`);
    await admin.query('RESET ROLE');
    const { rows } = await admin.query(
      `SELECT public._effective_contact_channels(contact_channels, phone_number, telegram_username) AS c FROM profiles WHERE id = $1`,
      [id],
    );
    return rows[0].c as string[];
  } finally {
    await admin.query('ROLLBACK');
  }
}

describe.skipIf(!hasDatabase)('a signed-in member verifies a phone number', () => {
  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
  });
  afterAll(async () => {
    await admin.query('DELETE FROM ba_user WHERE id = ANY($1::uuid[])', [madeIds]).catch(() => {});
    await admin.end();
  });

  it('puts the number on the profile and unlocks Call and WhatsApp', async () => {
    const m = await emailMember();
    const phone = newPhone();
    await verify(m, phone);
    expect(await profilePhone(m.id)).toBe(phone);
    expect(await offeredChannels(m.id)).toEqual(['phone', 'whatsapp']);
  });

  it('repairs an account verified before the number was copied, at its next session', async () => {
    const m = await emailMember();
    const phone = newPhone();
    await verify(m, phone);
    await admin.query('UPDATE profiles SET phone_number = NULL WHERE id = $1', [m.id]);
    await ensurePhoneVerificationFor(m.id);
    expect(await profilePhone(m.id)).toBe(phone);
  });

  it('refuses a number another account uses', async () => {
    const [a, b] = [await emailMember(), await emailMember()];
    const phone = newPhone();
    await verify(a, phone);
    await expect(verify(b, phone)).rejects.toThrow(/already exists/i);
    expect(await profilePhone(b.id)).toBeNull();
  });

  it('refuses a wrong code', async () => {
    const m = await emailMember();
    const phone = newPhone();
    await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
    const wrong = codes.get(phone) === '000000' ? '111111' : '000000';
    await expect(
      auth.api.verifyPhoneNumber({ body: { phoneNumber: phone, code: wrong, updatePhoneNumber: true, currentPassword: PASSWORD } as never, headers: m.headers }),
    ).rejects.toThrow(/invalid otp/i);
    expect(await profilePhone(m.id)).toBeNull();
  });
});
