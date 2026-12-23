/**
 * Profile names are public, so a phone number must never become one (QA audit 2026-12-22). The sign-up paths run through the REAL
 * Better Auth instance, as in `profile-email.db.test.ts`; the remediation migration runs inside a rolled-back transaction.
 */

import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { createGezalinkAuth } from '@Gezalink/auth';

import { hasDatabase } from './db-harness';

const codes = new Map<string, string>();
const auth = createGezalinkAuth({
  sendSms: async (to: string, body: string) => void codes.set(to, body.match(/\d{6}/)![0]),
  sendOtpEmail: async () => {},
  sendPasswordResetEmail: async () => {},
} as never);

let admin: Client; // the connecting superuser
const madeIds: string[] = [];

const nameOf = async (id: string) =>
  (await admin.query<{ full_name: string }>('SELECT full_name FROM profiles WHERE id = $1::uuid', [id])).rows[0]?.full_name;

async function phoneSignUp() {
  const phone = `+2519${String(randomInt(10_000_000, 99_999_999))}`;
  await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
  const { headers, response } = await auth.api.verifyPhoneNumber({ body: { phoneNumber: phone, code: codes.get(phone)! }, returnHeaders: true });
  const id = (response as { user: { id: string } }).user.id;
  madeIds.push(id);
  return { id, phone, headers: new Headers({ cookie: headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') }) };
}

describe.skipIf(!hasDatabase)('profile names never hold a phone number', () => {
  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    await admin.connect();
  });

  afterAll(async () => {
    await admin.query('SET session_replication_role = replica');
    for (const [table, column] of [['verifications', 'profile_id'], ['profiles', 'id'], ['ba_session', '"userId"'], ['ba_account', '"userId"'], ['ba_user', 'id']]) {
      await admin.query(`DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`, [madeIds]);
    }
    await admin.end();
  });

  it('a phone sign-up gets the neutral name, and a name set afterwards replaces it once', async () => {
    const me = await phoneSignUp();
    expect(await nameOf(me.id)).toBe('Gezalink User');

    await auth.api.updateUser({ body: { name: me.phone }, headers: me.headers });
    expect(await nameOf(me.id)).toBe('Gezalink User');

    await auth.api.updateUser({ body: { name: 'Hana Bekele' }, headers: me.headers });
    expect(await nameOf(me.id)).toBe('Hana Bekele');

    await auth.api.updateUser({ body: { name: 'Someone Else' }, headers: me.headers });
    expect(await nameOf(me.id)).toBe('Hana Bekele');
  });

  it('the migration repairs affected accounts and keeps real names', async () => {
    const sql = readFileSync(path.resolve(__dirname, '../../../database/prisma/migrations/20261231120000_v2_phone_names/migration.sql'), 'utf8');
    const row = () => ({ id: randomUUID(), tag: randomUUID().slice(0, 8) });
    const [bare, recoverable, localPart, real] = [row(), row(), row(), row()];
    await admin.query('BEGIN');
    try {
      const seed = async (r: { id: string; tag: string }, profileName: string, authName: string, email = `${r.tag}@example.test`) => {
        await admin.query(`INSERT INTO ba_user (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $2, $3, false, now(), now())`, [r.id, authName, email]);
        await admin.query(`INSERT INTO profiles (id, full_name, email, role) VALUES ($1, $2, $3, 'user')`, [r.id, profileName, email]);
      };
      await seed(bare, '+251911000111', '+251911000111');
      await seed(recoverable, '0911000222', 'Dawit Alemu');
      await seed(localPart, localPart.tag, 'Sara Tesfaye');
      await seed(real, 'Meron Haile', '+251911000333');

      await admin.query(sql);
      await admin.query(sql); // safe to run twice

      expect([await nameOf(bare.id), await nameOf(recoverable.id), await nameOf(localPart.id), await nameOf(real.id)])
        .toEqual(['Gezalink User', 'Dawit Alemu', 'Sara Tesfaye', 'Meron Haile']);
      const left = await admin.query('SELECT name FROM ba_user WHERE id = ANY($1::uuid[])', [[bare.id, real.id]]);
      expect(left.rows.map((r: { name: string }) => r.name)).toEqual(['Gezalink User', 'Gezalink User']);
    } finally {
      await admin.query('ROLLBACK');
    }
  });
});
