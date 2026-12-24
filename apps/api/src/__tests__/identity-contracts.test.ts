/**
 * The identity contracts (S3.4): the lister's verification flow and the public badges, through the real server.
 *
 * Without a database: the three lister endpoints turn a guest away with 401, malformed input is a 422 before the database, and the
 * public badges endpoint answers a guest. With one (`DATABASE_URL` of a database built from the baseline plus the S3.4 migration):
 * a lister walks upload slot -> submit -> list over HTTP, a moderator's approval and revocation (a service door with no REST
 * endpoint) show up in the badges at the very next read, and the refusals come out as the bare codes the apps index their copy on.
 *
 * The identity hook is replaced by one that reads `x-test-user` (as `listings-contracts.test.ts` does). The private bucket is
 * replaced by an in-memory one: what is being tested is the contract and the database, not R2 (`storage-r2.test.ts` covers that).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CONTRACT_NAMES, contracts } from '@Gezalink/core-sdk/contracts';
import { prisma } from '@Gezalink/database';

vi.mock('../context.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../context.ts')>();
  return {
    ...original,
    resolveIdentity: async (req: { headers: Record<string, string | string[] | undefined> }) => {
      const id = req.headers['x-test-user'];
      const at = req.headers['x-test-signed-in-at'];
      return typeof id === 'string' ? { id, email: null, phone: null, session_created_at: typeof at === 'string' ? new Date(at) : null } : null;
    },
  };
});

/** The "bucket": every key a presigned PUT was issued for counts as uploaded. */
const uploaded = new Set<string>();
vi.mock('@Gezalink/api/storage', async (importOriginal) => {
  const original = await importOriginal<typeof import('@Gezalink/api/storage')>();
  return {
    ...original,
    presignStoragePut: async (key: string) => {
      uploaded.add(key);
      return `https://r2.test/put/${key}`;
    },
    presignStorageGet: async (key: string) => `https://r2.test/get/${key}`,
    storageObjectExists: async (key: string) => uploaded.has(key),
    storageObjectSize: async (key: string) => (uploaded.has(key) ? 1024 : null),
  };
});

const hasDatabase = Boolean(process.env.DATABASE_URL);
const IDENTITY = CONTRACT_NAMES.filter((n) => n.startsWith('identity.'));

let app: FastifyInstance;

beforeAll(async () => {
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  const { build } = await import('../server.ts');
  app = build();
  await app.ready();
});
afterAll(async () => {
  await app?.close();
});

const ZERO = '00000000-0000-4000-8000-000000000001';
const urlOf = (path: string) => `/v1${path.replace(/:[a-z_]+/g, ZERO)}`;
const call = async (as: string | null, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, extra: Record<string, string> = {}) => {
  const res = await app.inject({ method, url: `/v1${url}`, headers: as ? { 'x-test-user': as, ...extra } : {}, payload });
  return { status: res.statusCode, body: res.json() as { data: any; error: string | null; message?: string } };
};

describe('identity contracts (no database)', () => {
  it('declares the four endpoints of S3.4, the five of S6.4 (agency and lister card), the picture upload of dec-23 and the account deletion of R3.1', () => {
    expect(IDENTITY.map((n) => `${contracts[n].method} ${contracts[n].path}`).sort()).toEqual([
      'DELETE /me',
      'GET /agency-slugs/:slug',
      'GET /listings/:id/lister',
      'GET /me/agency',
      'GET /me/verifications',
      'GET /profiles/:id/badges',
      'POST /me/agency',
      'POST /me/agency/uploads',
      'POST /me/verifications',
      'POST /me/verifications/uploads',
      'PUT /me/agency',
    ]);
  });

  it.each(IDENTITY.filter((n) => contracts[n].auth === 'required'))('%s turns a guest away with 401 unauthenticated', async (name) => {
    const c = contracts[name];
    const res = await app.inject({ method: c.method, url: urlOf(c.path), payload: c.method === 'GET' ? undefined : {} });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ data: null, error: 'unauthenticated' });
  });

  it('the badges endpoint is public: a guest may read the badges of a profile', async () => {
    expect(contracts['identity.getProfileBadges'].auth).toBe('public');
  });

  it('malformed input from a signed-in caller is 422 invalid_input, before the database', async () => {
    const as = ZERO;
    for (const [url, payload] of [
      ['/me/verifications/uploads', {}],
      ['/me/verifications/uploads', { content_type: 'image/jpeg' }],
      ['/me/verifications', {}],
      ['/me/verifications', { kind: 'phone', document_type: 'otp', document_no: '1', name_on_document: 'x', evidence_keys: ['verifications/a/b.jpg'] }],
      ['/me/verifications', { kind: 'identity', document_type: 'national_id', document_no: '123', name_on_document: 'Abebe', evidence_keys: [] }],
      ['/me/verifications', { kind: 'identity', document_type: 'national_id', document_no: '123', name_on_document: 'Abebe', evidence_keys: ['a', 'b', 'c', 'd'] }],
      ['/me/verifications', { kind: 'identity', document_type: 'national_id', document_no: '123', name_on_document: 'Abebe', evidence_keys: ['a'], status: 'approved' }],
    ] as const) {
      const res = await call(as, 'POST', url, payload);
      expect(res.status, `${url} ${JSON.stringify(payload)}`).toBe(422);
      expect(res.body.error).toBe('invalid_input');
    }
    expect((await call(null, 'GET', '/profiles/not-a-uuid/badges')).status).toBe(422);
    // R3.1: a reason longer than 500 characters is refused before the database
    const long = await app.inject({ method: 'DELETE', url: `/v1/me?reason=${'x'.repeat(501)}`, headers: { 'x-test-user': as } });
    expect(long.statusCode).toBe(422);
    expect(long.json().error).toBe('invalid_input');
  });
});

describe.skipIf(!hasDatabase)('identity contracts: a lister over HTTP (database)', () => {
  const made = { profiles: [] as string[], cities: [] as string[], subCities: [] as string[] };
  let lister: string;
  let agency: string;
  let moderator: string;

  beforeAll(async () => {
    const mk = async (role: 'user' | 'moderator', over: { account?: 'individual' | 'agency'; name?: string } = {}) => {
      const p = await prisma.profile.create({
        data: { id: crypto.randomUUID(), full_name: over.name ?? `HTTP ${role}`, role, ...(over.account ? { account_type: over.account } : {}) },
      });
      made.profiles.push(p.id);
      if (role === 'user') await prisma.verification.create({ data: { profile_id: p.id, kind: 'phone', status: 'approved' } });
      return p.id;
    };
    lister = await mk('user', { account: 'individual', name: 'Abebe Kebede Tadesse' });
    agency = await mk('user', { account: 'agency', name: 'Agency Owner' });
    moderator = await mk('moderator');
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM public.job_outbox WHERE payload ->> 'recipient_id' = ANY(${made.profiles}::text[]) OR payload ->> 'profile_id' = ANY(${made.profiles}::text[])`;
    await prisma.auditLog.deleteMany({ where: { OR: [{ actor_id: { in: made.profiles } }, { entity_id: { in: made.profiles } }] } });
    await prisma.verification.deleteMany({ where: { profile_id: { in: made.profiles } } });
    await prisma.$executeRaw`DELETE FROM public.listings WHERE owner_id = ANY(${made.profiles}::uuid[])`;
    await prisma.$executeRaw`DELETE FROM public.sub_cities WHERE id = ANY(${made.subCities}::uuid[])`;
    await prisma.$executeRaw`DELETE FROM public.cities WHERE id = ANY(${made.cities}::uuid[])`;
    await prisma.profile.deleteMany({ where: { id: { in: made.profiles } } });
  });

  it('upload slot -> submit -> list, then a moderator approves and the badge shows at the next read, and revoking removes it', async () => {
    // the slot: a key under the lister's own prefix and a presigned PUT for exactly it
    const slotA = await call(lister, 'POST', '/me/verifications/uploads', { content_type: 'image/jpeg', size_bytes: 1_500_000 });
    expect(slotA.status).toBe(200);
    expect(slotA.body.data.key).toMatch(new RegExp(`^verifications/${lister}/[0-9a-f-]{36}\\.jpg$`));
    expect(slotA.body.data.upload_url).toBe(`https://r2.test/put/${slotA.body.data.key}`);
    expect(slotA.body.data.expires_in).toBe(300);
    const slotB = await call(lister, 'POST', '/me/verifications/uploads', { content_type: 'image/png', size_bytes: 900_000 });

    expect((await call(lister, 'POST', '/me/verifications/uploads', { content_type: 'text/html', size_bytes: 10 })).body.error).toBe('unsupported_format');
    expect((await call(lister, 'POST', '/me/verifications/uploads', { content_type: 'image/png', size_bytes: 9 * 1024 * 1024 })).body.error).toBe('file_too_large');

    // before anything is submitted: the phone badge only
    const before = await call(lister, 'GET', '/me/verifications');
    expect(before.body.data).toMatchObject({ account_type: 'individual', phone_verified: true, badges: { trust: ['phone_verified'] } });
    expect(before.body.data.items.map((i: { kind: string }) => i.kind)).toEqual(['phone']);

    const input = {
      kind: 'identity', document_type: 'national_id', document_no: 'ET-123456', name_on_document: 'Abebe Kebede Tadesse',
      evidence_keys: [slotA.body.data.key, slotB.body.data.key],
    };
    // a licence from an individual, a key that is not theirs, and a file that was never uploaded
    expect((await call(lister, 'POST', '/me/verifications', { ...input, kind: 'business_license', document_type: 'trade_license', expires_on: '2099-01-01' })).body.error).toBe('wrong_account_type');
    expect((await call(lister, 'POST', '/me/verifications', { ...input, evidence_keys: [`verifications/${agency}/x.jpg`] })).body.error).toBe('invalid_evidence_key');
    expect((await call(lister, 'POST', '/me/verifications', { ...input, evidence_keys: [`verifications/${lister}/never-uploaded.jpg`] })).body.error).toBe('evidence_not_uploaded');

    const submitted = await call(lister, 'POST', '/me/verifications', input);
    expect(submitted.status).toBe(200);
    expect(submitted.body.data).toMatchObject({ kind: 'identity', status: 'submitted', document_type: 'national_id', evidence_count: 2, decided_at: null });
    const id: string = submitted.body.data.id;
    const again = await call(lister, 'POST', '/me/verifications', input);
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('verification_pending');

    // waiting: still no document badge, and a guest is told nothing about a profile with no public page
    expect((await call(lister, 'GET', `/profiles/${lister}/badges`)).body.data.trust).toEqual(['phone_verified']);
    expect((await call(null, 'GET', `/profiles/${lister}/badges`)).body.data).toEqual({ trust: [], status: [], memberSince: null });

    // the moderator's approval has no REST endpoint (the admin console calls the service); do what its door does
    await prisma.$queryRaw`SELECT public._transition_verification(${id}::uuid, 'approved'::"VerificationStatus", 'submitted'::"VerificationStatus")`;
    const mine = await call(lister, 'GET', '/me/verifications');
    expect(mine.body.data.items[0]).toMatchObject({ id, status: 'approved' });
    expect(mine.body.data.badges.trust).toEqual(['verified_owner', 'phone_verified']);
    expect((await call(lister, 'POST', '/me/verifications', input)).body.error).toBe('already_verified');

    expect((await call(lister, 'GET', `/profiles/${lister}/badges`)).body.data.trust).toEqual(['verified_owner', 'phone_verified']);

    // revoked: the badge is gone at the very next read
    await prisma.$queryRaw`SELECT public._transition_verification(${id}::uuid, 'revoked'::"VerificationStatus", 'approved'::"VerificationStatus")`;
    expect((await call(lister, 'GET', '/me/verifications')).body.data.badges.trust).toEqual(['phone_verified']);
    expect((await call(lister, 'GET', `/profiles/${lister}/badges`)).body.data.trust).toEqual(['phone_verified']);
  });

  it('shows a guest the badges of a profile with a public page, and of nobody else', async () => {
    const hidden = await call(null, 'GET', `/profiles/${agency}/badges`);
    expect(hidden.status).toBe(200);
    expect(hidden.body.data).toEqual({ trust: [], status: [], memberSince: null });
    await prisma.agencyProfile.create({ data: { profile_id: agency, business_name: 'HTTP Agency', slug: `http-agency-${agency.slice(0, 8)}` } });
    const shown = await call(null, 'GET', `/profiles/${agency}/badges`);
    expect(shown.body.data.status).toContain('member_since');
    expect(shown.body.data.memberSince).toBe(new Date().getUTCFullYear());
    await prisma.agencyProfile.delete({ where: { profile_id: agency } });
  });

  it('R3.1: DELETE /me needs a recent sign-in, deletes the account, and a second call is refused', async () => {
    const me = (await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: 'HTTP leaver', role: 'user', email: `leaver-${crypto.randomUUID()}@example.com` } })).id;
    made.profiles.push(me);
    const [city] = await prisma.$queryRaw<{ id: string }[]>`INSERT INTO public.cities (name) VALUES ('HTTP leaver city ' || gen_random_uuid()) RETURNING id`;
    const [sub] = await prisma.$queryRaw<{ id: string }[]>`INSERT INTO public.sub_cities (city_id, name) VALUES (${city!.id}::uuid, 'HTTP leaver sub') RETURNING id`;
    made.subCities.push(sub!.id);
    made.cities.push(city!.id);
    await prisma.$executeRaw`INSERT INTO public.listings (title, description, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, published_at, ranked_at, expires_at)
      VALUES ('HTTP leaver listing', ${'d'.repeat(100)}, 1000, 'apartment', 'rent', ${sub!.id}::uuid, ${me}::uuid, 'active', now(), now(), now(), now() + interval '20 days')`;

    // no sign-in time, and a stale one: refused, and nothing changed
    expect(await call(me, 'DELETE', '/me')).toMatchObject({ status: 403, body: { error: 'reauth_required' } });
    const stale = new Date(Date.now() - 6 * 60_000).toISOString();
    expect(await call(me, 'DELETE', '/me', undefined, { 'x-test-signed-in-at': stale })).toMatchObject({ status: 403, body: { error: 'reauth_required' } });
    expect((await prisma.profile.findUniqueOrThrow({ where: { id: me } })).status).toBe('active');

    const fresh = { 'x-test-signed-in-at': new Date().toISOString() };
    const done = await call(me, 'DELETE', '/me', undefined, fresh);
    expect(done.status).toBe(200);
    expect(done.body.data).toEqual({ deleted: true, listings_archived: 1, orders_cancelled: 0, orders_left_for_finance: 0, subscriptions_ended: 0 });
    const after = await prisma.profile.findUniqueOrThrow({ where: { id: me } });
    expect(after).toMatchObject({ status: 'deleted', full_name: 'Deleted user', email: null, phone_number: null });
    expect(await prisma.$queryRaw`SELECT 1 FROM public.job_outbox WHERE kind = 'account.purge_auth' AND payload ->> 'profile_id' = ${me}`).toHaveLength(1);

    // the account is gone: the matrix refuses it, whatever it signed in with a moment ago
    expect((await call(me, 'DELETE', '/me', undefined, fresh)).status).toBe(403);
    expect((await call(me, 'GET', '/me/verifications')).status).toBe(403);
  });

  it('refuses staff the lister endpoints, and an agency an ID check', async () => {
    expect((await call(moderator, 'GET', '/me/verifications')).body.error).toBe('forbidden');
    expect((await call(moderator, 'POST', '/me/verifications/uploads', { content_type: 'image/png', size_bytes: 10 })).body.error).toBe('forbidden');
    const slot = await call(agency, 'POST', '/me/verifications/uploads', { content_type: 'image/png', size_bytes: 10 });
    const res = await call(agency, 'POST', '/me/verifications', {
      kind: 'identity', document_type: 'passport', document_no: 'EP1234567', name_on_document: 'Agency Owner', evidence_keys: [slot.body.data.key],
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('wrong_account_type');
  });
});
