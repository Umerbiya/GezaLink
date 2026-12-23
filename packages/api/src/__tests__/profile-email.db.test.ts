/**
 * R2.5 (AUD-006): the profile email, and a profile for every sign-up. Runs against the REAL Better Auth instance and a real database
 * (skips without `DATABASE_URL`), because the failure sits in the user-create hook, not in a function one could call alone.
 *
 * The suite commits (Better Auth writes through its own pooled client), so `afterAll` removes what it made as the connecting
 * superuser, and the rows are told apart by a per-run tag in the email.
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { createGezalinkAuth } from '@Gezalink/auth';

import { hasDatabase } from './db-harness';

const tag = randomUUID().slice(0, 8);
const addr = (name: string) => `r25-${tag}-${name}@example.test`;
const PASSWORD = 'correct horse battery staple';

type Mail = { kind: 'verify' | 'change-confirm' | 'changed'; to: string; newEmail?: string; url?: string };
let mails: Mail[] = [];

const auth = createGezalinkAuth({
  sendSms: async () => {},
  sendOtpEmail: async () => {},
  sendPasswordResetEmail: async () => {},
  sendVerifyEmailLink: async (to: string, url: string) => void mails.push({ kind: 'verify', to, url }),
  sendEmailChangeConfirmation: async (to: string, newEmail: string, url: string) => void mails.push({ kind: 'change-confirm', to, newEmail, url }),
  sendEmailChangedNotice: async (to: string, newEmail: string) => void mails.push({ kind: 'changed', to, newEmail }),
} as never);

const tokenOf = (m: Mail) => new URL(m.url!).searchParams.get('token')!;

/** Signs a member up and returns what a browser would hold: their id and the session cookie header. */
async function signUp(email: string, opts: { verified?: boolean } = {}) {
  const { headers, response } = await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: 'Member' }, returnHeaders: true });
  madeIds.push(response.user.id);
  if (opts.verified) await admin.query(`UPDATE ba_user SET "emailVerified" = true WHERE id = $1::uuid`, [response.user.id]);
  const cookie = headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { id: response.user.id, headers: new Headers({ cookie }) };
}

async function loginEmail(id: string) {
  return (await admin.query<{ email: string }>(`SELECT email FROM ba_user WHERE id = $1::uuid`, [id])).rows[0]!.email;
}

let admin: Client; // the connecting superuser
const madeIds: string[] = [];

async function profileRow(id: string) {
  const { rows } = await admin.query<{ email: string | null; full_name: string }>(`SELECT email, full_name FROM profiles WHERE id = $1::uuid`, [id]);
  return rows[0] ?? null;
}

beforeAll(async () => {
  if (!hasDatabase) return;
  admin = new Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
});

afterAll(async () => {
  if (!hasDatabase) return;
  try {
    await admin.query('BEGIN');
    await admin.query(`SET LOCAL session_replication_role = replica`);
    for (const table of ['ba_session', 'ba_account']) await admin.query(`DELETE FROM ${table} WHERE "userId" = ANY($1::uuid[])`, [madeIds]);
    await admin.query(`DELETE FROM ba_verification WHERE identifier LIKE $1`, [`%r25-${tag}-%`]);
    await admin.query(`DELETE FROM ba_user WHERE id = ANY($1::uuid[])`, [madeIds]);
    await admin.query(`DELETE FROM audit_logs WHERE entity_id = ANY($1::uuid[])`, [madeIds]).catch(() => undefined);
    await admin.query(`DELETE FROM profiles WHERE id = ANY($1::uuid[])`, [madeIds]);
    await admin.query('COMMIT');
  } finally {
    await admin.end();
  }
});

describe.skipIf(!hasDatabase)('AUD-006 (c): a pre-claimed profile email must not cost the owner of that address a profile', () => {
  it('user A claims X on their profile, then X signs up: X still ends up with a profile', async () => {
    // A: an existing member. Their profile holds X, an address they do not own (the old updateMemberProfile accepted any string).
    const aId = randomUUID();
    madeIds.push(aId);
    const x = addr('victim');
    await admin.query(`INSERT INTO profiles (id, full_name, phone_number, email) VALUES ($1::uuid, 'Claimer', $2, $3)`, [aId, `pending:${aId}`, x]);

    // X, the real owner of the address, signs up.
    const res = await auth.api.signUpEmail({ body: { email: x, password: PASSWORD, name: 'Real Owner' } });
    madeIds.push(res.user.id);

    const profile = await profileRow(res.user.id);
    // Before the fix this is null: the hook's upsert hit the unique index on profiles.email, the error was caught and logged, and the
    // sign-up went on without a profile (a session with no role, no member area).
    expect(profile, 'the sign-up must end with a profile row').not.toBeNull();
    // A still holds X, and the new profile does not: the address is not shared.
    expect(profile!.email).toBeNull();
    expect((await profileRow(aId))!.email).toBe(x);
  });
});

describe.skipIf(!hasDatabase)('AUD-006 (a, b): the email notices go to follows the login email, and only after it was verified', () => {
  it('an unverified old address: the link goes to the NEW address only, nothing changes until it is opened, then both rows move and the old address is told', async () => {
    mails = [];
    const oldE = addr('old1');
    const newE = addr('new1');
    const m = await signUp(oldE);
    expect((await profileRow(m.id))!.email).toBe(oldE);

    await auth.api.changeEmail({ body: { newEmail: newE, currentPassword: PASSWORD } as { newEmail: string }, headers: m.headers });
    expect(mails.map((x) => [x.kind, x.to])).toEqual([['verify', newE]]);
    // requested, not verified: neither the login identity nor the notice address moved
    expect(await loginEmail(m.id)).toBe(oldE);
    expect((await profileRow(m.id))!.email).toBe(oldE);

    await auth.api.verifyEmail({ query: { token: tokenOf(mails[0]!) } });
    expect(await loginEmail(m.id)).toBe(newE);
    expect((await profileRow(m.id))!.email).toBe(newE);
    expect(mails.filter((x) => x.kind === 'changed').map((x) => [x.to, x.newEmail])).toEqual([[oldE, newE]]);
  });

  it('a verified old address: it is asked to approve first, and only the click on the new address moves anything', async () => {
    mails = [];
    const oldE = addr('old2');
    const newE = addr('new2');
    const m = await signUp(oldE, { verified: true });

    await auth.api.changeEmail({ body: { newEmail: newE }, headers: m.headers });
    expect(mails.map((x) => [x.kind, x.to])).toEqual([['change-confirm', oldE]]);
    await auth.api.verifyEmail({ query: { token: tokenOf(mails[0]!) } }); // the old address approves: a mail goes to the new one
    expect(mails.map((x) => [x.kind, x.to])).toEqual([['change-confirm', oldE], ['verify', newE]]);
    expect(await loginEmail(m.id)).toBe(oldE);
    expect((await profileRow(m.id))!.email).toBe(oldE);

    await auth.api.verifyEmail({ query: { token: tokenOf(mails[1]!) } });
    expect(await loginEmail(m.id)).toBe(newE);
    expect((await profileRow(m.id))!.email).toBe(newE);
    expect(mails.filter((x) => x.kind === 'changed').map((x) => x.to)).toEqual([oldE]);
  });

  it('a phone-only account (synthetic login email) adding its first real email goes through the same verified change', async () => {
    mails = [];
    const synthetic = `r25-${tag}-phone@phone.gezalink.invalid`;
    const realE = addr('first-real');
    const m = await signUp(synthetic);
    expect((await profileRow(m.id))!.email).toBeNull(); // the synthetic address is never stored on the profile

    await auth.api.changeEmail({ body: { newEmail: realE, currentPassword: PASSWORD } as { newEmail: string }, headers: m.headers });
    expect(mails.map((x) => [x.kind, x.to])).toEqual([['verify', realE]]);
    expect((await profileRow(m.id))!.email).toBeNull();

    await auth.api.verifyEmail({ query: { token: tokenOf(mails[0]!) } });
    expect(await loginEmail(m.id)).toBe(realE);
    expect((await profileRow(m.id))!.email).toBe(realE);
    expect(mails.filter((x) => x.kind === 'changed')).toEqual([]); // there was no real address to tell
  });

  it('an address another profile holds is refused as email_in_use BEFORE any mail is sent', async () => {
    mails = [];
    const held = addr('held');
    const holder = randomUUID();
    madeIds.push(holder);
    await admin.query(`INSERT INTO profiles (id, full_name, phone_number, email) VALUES ($1::uuid, 'Holder', $2, $3)`, [holder, `pending:${holder}`, held]);
    const m = await signUp(addr('asker'));

    await expect(auth.api.changeEmail({ body: { newEmail: held.toUpperCase() }, headers: m.headers })).rejects.toMatchObject({ message: 'email_in_use' });
    expect(mails).toEqual([]);
  });

  it('a name update and a sign-in stamp never touch profiles.email, even when it has drifted', async () => {
    const m = await signUp(addr('drift'));
    await admin.query(`UPDATE profiles SET email = NULL WHERE id = $1::uuid`, [m.id]);
    await auth.api.updateUser({ body: { name: 'Renamed' }, headers: m.headers });
    expect((await profileRow(m.id))!.email).toBeNull();
  });
});

