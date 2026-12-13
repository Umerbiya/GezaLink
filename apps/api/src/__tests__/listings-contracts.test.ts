/**
 * The listings contracts (S3.1), the first `auth: 'required'` contract-first endpoints, through the real server.
 *
 * Without a database: every endpoint turns a guest away with 401 before anything else, and a signed-in caller's malformed input
 * is a 422 before the database. With one (`DATABASE_URL` of a database built from the baseline plus the S3.1 migration): a
 * lister walks the whole flow over HTTP, which is what proves the pieces that unit tests only cover separately: the session
 * becomes `current_actor()`, the service runs as `authenticated` under row security and column grants, and the refusals
 * come out as the bare codes the apps index their copy on.
 *
 * The identity hook is replaced by one that reads `x-test-user`, because signing a real Better Auth session is not what is
 * being tested; everything after `req.identity` is the production path.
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
      return typeof id === 'string' ? { id, email: null, phone: null } : null;
    },
  };
});

// No R2 in a test run: `addMedia` measures the stored photo (R2.3), so the bucket is a fake in which every object is 1 KiB.
vi.mock('@Gezalink/api/storage', async (importOriginal) => {
  const original = await importOriginal<typeof import('@Gezalink/api/storage')>();
  return { ...original, storageObjectSize: async () => 1024, deleteStorageObjects: async () => undefined };
});

const hasDatabase = Boolean(process.env.DATABASE_URL);
const LISTINGS = CONTRACT_NAMES.filter((n) => n.startsWith('listings.'));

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

describe('listings contracts (no database)', () => {
  it('declares the endpoints the plan names', () => {
    expect(LISTINGS).toHaveLength(22); // 18 from S3.1, the two check endpoints of S3.2, the wizard's draft save of S3.6, the submit plan of S4.4
    const route = (n: (typeof LISTINGS)[number]) => `${contracts[n].method} ${contracts[n].path}`;
    expect(LISTINGS.map(route).sort()).toEqual([
      'DELETE /listings/:id/media/:media_id',
      'GET /listings/:id/media',
      'GET /listings/:id/submit-plan',
      'GET /me/listings',
      'GET /me/listings/:id',
      'GET /me/listings/:id/checks',
      'PATCH /listings/:id',
      'POST /listings',
      'POST /listings/:id/archive',
      'POST /listings/:id/cancel-submission',
      'POST /listings/:id/checks',
      'POST /listings/:id/close',
      'POST /listings/:id/media',
      'POST /listings/:id/pause',
      'POST /listings/:id/renew',
      'POST /listings/:id/reopen',
      'POST /listings/:id/resume',
      'POST /listings/:id/submit',
      'POST /listings/:id/video',
      'POST /listings/draft',
      'PUT /listings/:id/media/:media_id/primary',
      'PUT /listings/:id/media/order',
    ].sort());
  });

  it.each(LISTINGS)('%s is required-auth and turns a guest away with 401 unauthenticated', async (name) => {
    const c = contracts[name];
    expect(c.auth).toBe('required');
    const res = await app.inject({ method: c.method, url: urlOf(c.path), payload: c.method === 'GET' || c.method === 'DELETE' ? undefined : {} });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ data: null, error: 'unauthenticated' });
  });

  it('malformed input from a signed-in caller is 422 invalid_input, before the database', async () => {
    const headers = { 'x-test-user': ZERO };
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload });
    for (const [url, payload] of [
      ['/v1/listings', {}],
      ['/v1/listings', { title: 'A two bedroom apartment', price: 5, property_type: 'castle', purpose: 'rent', sub_city_id: ZERO }],
      ['/v1/listings', { title: 'A two bedroom apartment', price: 5, property_type: 'house', purpose: 'rent', sub_city_id: ZERO, status: 'active' }],
      [`/v1/listings/${ZERO}/close`, { outcome: 'leased' }],
      [`/v1/listings/${ZERO}/media`, { storage_url: '' }],
      [`/v1/listings/${ZERO}/video`, { content_type: 'video/mp4' }],
      ['/v1/listings/draft', { purpose: 'rent', available_from: '15/01/2027' }],
      ['/v1/listings/draft', { purpose: 'lease' }],
      ['/v1/listings/draft', { status: 'active' }],
    ] as const) {
      const res = await post(url, payload);
      expect(res.statusCode, `${url} ${JSON.stringify(payload)}`).toBe(422);
      expect(res.json().error).toBe('invalid_input');
    }
    expect((await app.inject({ method: 'GET', url: '/v1/me/listings?limit=0', headers })).statusCode).toBe(422);
    expect((await app.inject({ method: 'GET', url: '/v1/me/listings?status=bogus', headers })).statusCode).toBe(422);
    expect((await app.inject({ method: 'PATCH', url: '/v1/listings/not-a-uuid', headers, payload: { title: 'x' } })).statusCode).toBe(422);
  });
});

describe.skipIf(!hasDatabase)('listings contracts: a lister over HTTP (database)', () => {
  const made = { profiles: [] as string[] };
  let lister: string;
  let stranger: string;
  let moderator: string;
  let subCity: string;

  const call = async (as: string | null, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) => {
    const res = await app.inject({ method, url: `/v1${url}`, headers: as ? { 'x-test-user': as } : {}, payload });
    return { status: res.statusCode, body: res.json() as { data: any; error: string | null; message?: string; details?: any } };
  };

  beforeAll(async () => {
    const mk = async (role: 'user' | 'moderator', phone: boolean) => {
      const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: `HTTP ${role}`, role } });
      made.profiles.push(p.id);
      if (phone) await prisma.verification.create({ data: { profile_id: p.id, kind: 'phone', status: 'approved' } });
      return p.id;
    };
    lister = await mk('user', true);
    stranger = await mk('user', true);
    moderator = await mk('moderator', false);
    const city = await prisma.city.create({ data: { name: `HTTP City ${crypto.randomUUID()}` } });
    subCity = (await prisma.subCity.create({ data: { city_id: city.id, name: 'HTTP Sub' } })).id;
  });

  afterAll(async () => {
    const listingIds = (await prisma.listing.findMany({ where: { owner_id: { in: made.profiles } }, select: { id: true } })).map((l) => l.id);
    await prisma.auditLog.deleteMany({ where: { entity_id: { in: listingIds } } });
    // the analysis jobs the photo trigger queued (S3.2)
    await prisma.$executeRaw`DELETE FROM public.job_outbox WHERE payload ->> 'listing_id' = ANY(${listingIds}::text[])`;
    await prisma.listingMedia.deleteMany({ where: { listing_id: { in: listingIds } } });
    await prisma.listingPriceHistory.deleteMany({ where: { listing_id: { in: listingIds } } });
    await prisma.listingRevision.deleteMany({ where: { listing_id: { in: listingIds } } });
    // a submit takes a slot (S4.3), and the ledger of it is append only: no application role may delete it, so the connecting superuser
    // does, with triggers off. Only this suite's own profiles' rows.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRaw`DELETE FROM public.entitlement_ledger WHERE entitlement_id IN (SELECT id FROM public.entitlements WHERE user_id = ANY(${made.profiles}::uuid[]))`;
      await tx.$executeRaw`DELETE FROM public.entitlements WHERE user_id = ANY(${made.profiles}::uuid[])`;
    });
    await prisma.listing.deleteMany({ where: { id: { in: listingIds } } });
    await prisma.verification.deleteMany({ where: { profile_id: { in: made.profiles } } });
    await prisma.profile.deleteMany({ where: { id: { in: made.profiles } } });
    await prisma.subCity.deleteMany({ where: { id: subCity } });
  });

  it('create -> edit -> photos -> submit (gated) -> moderator approves -> pause -> resume -> close, as the bare codes the apps know', async () => {
    const body = { title: 'Bright two bedroom apartment in Bole', price: 45000, property_type: 'apartment', purpose: 'rent', sub_city_id: subCity, bedrooms: 2 };

    const created = await call(lister, 'POST', '/listings', body);
    expect(created.status).toBe(200);
    expect(created.body.data).toMatchObject({ status: 'draft', owner_id: lister, price: '45000.00' });
    const id: string = created.body.data.id;

    // a stranger cannot see it; a moderator can read it but a lister door is closed to staff
    expect((await call(stranger, 'PATCH', `/listings/${id}`, { title: 'Hijacked listing title here' })).status).toBe(404);
    expect((await call(moderator, 'POST', `/listings/${id}/pause`)).body.error).toBe('forbidden');

    const edited = await call(lister, 'PATCH', `/listings/${id}`, { description: 'x'.repeat(90), price: 46000 });
    expect(edited.body.data).toMatchObject({ price: '46000.00', description: 'x'.repeat(90) });

    // submit is gated on three photos, and the refusal says which fields (details.missing)
    const early = await call(lister, 'POST', `/listings/${id}/submit`);
    expect(early.status).toBe(422);
    expect(early.body).toMatchObject({ error: 'incomplete_listing', message: 'incomplete_listing', details: { missing: ['photos'] } });
    for (const n of ['a', 'b', 'c']) {
      const photo = await call(lister, 'POST', `/listings/${id}/media`, { storage_url: `listings/${id}/${n}.webp` });
      expect(photo.status).toBe(200);
    }
    expect((await call(lister, 'POST', `/listings/${id}/media`, { storage_url: 'listings/elsewhere/x.webp' })).body.error).toBe('invalid_media_key');
    const media = await call(lister, 'GET', `/listings/${id}/media`);
    expect(media.body.data.map((m: { is_primary: boolean }) => m.is_primary)).toEqual([true, false, false]);

    // S3.2: nothing checked yet, so there is no recorded run; the dry run answers without storing
    expect((await call(lister, 'GET', `/me/listings/${id}/checks`)).body.data).toMatchObject({ run_id: null, results: [] });
    const dry = await call(lister, 'POST', `/listings/${id}/checks`);
    expect(dry.body.data).toMatchObject({ run_id: null, summary: { pass: 4, warn: 2, fail: 0 } }); // photos not analysed yet: two warnings
    expect((await call(lister, 'GET', `/me/listings/${id}/checks`)).body.data.run_id).toBeNull();

    // a lister with no trust badge waits for a moderator; the six checks are recorded
    const submitted = await call(lister, 'POST', `/listings/${id}/submit`);
    expect(submitted.body.data).toMatchObject({ id, status: 'pending_review', auto_published: false, checks: { pass: 4, warn: 2, fail: 0 } });
    expect((await call(lister, 'POST', `/listings/${id}/submit`)).body.error).toBe('invalid_status');
    const recorded = await call(lister, 'GET', `/me/listings/${id}/checks`);
    expect(recorded.body.data).toMatchObject({ trigger: 'submit', summary: { pass: 4, warn: 2, fail: 0 } });
    expect(recorded.body.data.results.map((r: { check: string }) => r.check)).toEqual([
      'required_fields', 'text_policy', 'duplicate_photos', 'duplicate_listing', 'price_sanity', 'image_quality',
    ]);
    expect((await call(stranger, 'GET', `/me/listings/${id}/checks`)).status).toBe(404);
    expect((await call(stranger, 'POST', `/listings/${id}/checks`)).status).toBe(404);

    // approval is a moderator door with no REST endpoint (S3.3: the admin console calls the service). Move it to active as the service role would
    await prisma.$queryRaw`SELECT public._transition_listing(${id}::uuid, 'active'::"ListingStatus", 'pending_review'::"ListingStatus")`;

    expect((await call(lister, 'POST', `/listings/${id}/pause`)).body.data.status).toBe('paused');
    expect((await call(lister, 'POST', `/listings/${id}/resume`)).body.data.status).toBe('active');
    expect((await call(lister, 'POST', `/listings/${id}/close`, { outcome: 'sold' })).body.error).toBe('invalid_outcome');
    expect((await call(lister, 'POST', `/listings/${id}/close`, { outcome: 'rented' })).body.data.status).toBe('rented');
    expect((await call(lister, 'PATCH', `/listings/${id}`, { title: 'Too late to rename this one' })).body.error).toBe('invalid_status');

    const mine = await call(lister, 'GET', '/me/listings?limit=5');
    expect(mine.body.data.items.map((r: { id: string }) => r.id)).toEqual([id]);
    expect(mine.body.data.items[0]).toMatchObject({ status: 'rented', photo_count: 3 });
    expect((await call(stranger, 'GET', '/me/listings')).body.data.items).toEqual([]);
    expect((await call(stranger, 'GET', `/me/listings/${id}`)).status).toBe(404);
    expect((await call(lister, 'GET', `/me/listings/${id}`)).body.data.id).toBe(id);
  });

  it('the app wizard: a draft is saved as it is filled in, with the date it is available from (S3.6)', async () => {
    // the first save needs the three fields the row cannot exist without
    expect((await call(lister, 'POST', '/listings/draft', { title: 'Only a title so far' })).body.error).toBe('invalid_input');
    expect((await call(lister, 'POST', '/listings/draft', { purpose: 'rent', property_type: 'apartment', sub_city_id: crypto.randomUUID() })).body.error).toBe('invalid_sub_city');

    const first = await call(lister, 'POST', '/listings/draft', { purpose: 'rent', property_type: 'apartment', sub_city_id: subCity });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ status: 'draft', title: '', price: '0.00', available_from: null, owner_id: lister });
    const id: string = first.body.data.id;

    const filled = await call(lister, 'POST', '/listings/draft', {
      id, title: 'Bright two bedroom apartment in Bole', price: 45000, bedrooms: 2, bathrooms: 1, has_parking: true, available_from: '2027-01-15',
    });
    expect(filled.body.data).toMatchObject({
      id, title: 'Bright two bedroom apartment in Bole', price: '45000.00', available_from: '2027-01-15',
      metadata: { bedrooms: 2, bathrooms: 1, has_parking: true },
    });
    expect((await call(lister, 'POST', '/listings/draft', { id, available_from: '2099-01-01' })).body.error).toBe('invalid_date');
    expect((await call(lister, 'POST', '/listings/draft', { id, available_from: null })).body.data.available_from).toBeNull();

    // a stranger cannot save into it; the read-back carries the date
    expect((await call(stranger, 'POST', '/listings/draft', { id, title: 'Hijacked listing title here' })).status).toBe(404);
    expect((await call(lister, 'PATCH', `/listings/${id}`, { available_from: '2027-02-01' })).body.data.available_from).toBe('2027-02-01');
    expect((await call(lister, 'GET', `/me/listings/${id}`)).body.data.available_from).toBe('2027-02-01');
  });

  it('a suspended lister reads but cannot write, and a staff account cannot create', async () => {
    const susp = (await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: 'HTTP suspended', status: 'suspended' } })).id;
    made.profiles.push(susp);
    const body = { title: 'Bright two bedroom apartment in Bole', price: 45000, property_type: 'apartment', purpose: 'rent', sub_city_id: subCity };
    expect((await call(susp, 'POST', '/listings', body)).body.error).toBe('account_suspended');
    expect((await call(susp, 'GET', '/me/listings')).status).toBe(200);
    const staff = await call(moderator, 'POST', '/listings', body);
    expect(staff.status).toBe(403);
    expect(staff.body.error).toBe('forbidden');
  });
});
