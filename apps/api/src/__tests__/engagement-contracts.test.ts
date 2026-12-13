/**
 * The engagement contracts (S5.1): messaging through the real server.
 *
 * Without a database: every endpoint turns a guest away with 401, malformed input is a 422 before the database, and the surface is what the
 * spec lists. With one (`DATABASE_URL` of a database built through the S5.1 migration): a seeker opens a thread, writes, the lister reads and
 * replies, edits and deletes follow their window, a listing that leaves closes the thread (409 `conversation_closed`), a block closes it
 * both ways (409 `conversation_blocked`), a stranger gets 404 `conversation_not_found`, and the private bucket is a stub.
 *
 * The identity hook is replaced by one that reads `x-test-user` (as `identity-contracts.test.ts` does).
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
    deleteStorageObjects: async () => undefined,
  };
});

const hasDatabase = Boolean(process.env.DATABASE_URL);
const ENGAGEMENT = CONTRACT_NAMES.filter((n) => n.startsWith('engagement.'));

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
const urlOf = (path: string) => path.replace(/:[a-z_]+/g, ZERO);
type Res = { status: number; body: { data: any; error: string | null; message?: string } };
const call = async (as: string | null, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object): Promise<Res> => {
  const res = await app.inject({ method, url: `/v1${url}`, headers: as ? { 'x-test-user': as } : {}, payload: method === 'GET' || method === 'DELETE' ? undefined : payload });
  return { status: res.statusCode, body: res.json() };
};

describe('engagement contracts (no database)', () => {
  it('declares the seventeen messaging endpoints of S5.1, the eight offer endpoints of S5.2, the ten viewing endpoints of S5.3 and the four contact and analytics endpoints of S5.4 plus the three contact-preference endpoints', () => {
    expect(ENGAGEMENT.map((n) => `${contracts[n].method} ${contracts[n].path}`).sort()).toEqual([
      'DELETE /messages/:id',
      'DELETE /users/:id/block',
      'GET /conversations',
      'GET /conversations/:id',
      'GET /conversations/:id/messages',
      'GET /listings/:id/analytics',
      'GET /listings/:id/contact-channels',
      'GET /me/blocks',
      'GET /me/contact-preferences',
      'GET /me/inbox/unread',
      'GET /me/listing-stats',
      'GET /me/offers',
      'GET /me/viewings',
      'GET /offers/:id',
      'GET /viewings/:id',
      'GET /viewings/:id/calendar',
      'PATCH /messages/:id',
      'POST /conversations',
      'POST /conversations/:id/archive',
      'POST /conversations/:id/attachment-upload',
      'POST /conversations/:id/messages',
      'POST /conversations/:id/mute',
      'POST /conversations/:id/read',
      'POST /listing-events',
      'POST /listings/:id/offers',
      'POST /listings/:id/reveal-phone',
      'POST /listings/:id/viewings',
      'POST /messages/:id/hide',
      'POST /messages/:id/report',
      'POST /offers/:id/accept',
      'POST /offers/:id/counter',
      'POST /offers/:id/decline',
      'POST /offers/:id/rescind',
      'POST /offers/:id/retract',
      'POST /users/:id/block',
      'POST /viewings/:id/cancel',
      'POST /viewings/:id/complete',
      'POST /viewings/:id/confirm',
      'POST /viewings/:id/decline',
      'POST /viewings/:id/no-show',
      'POST /viewings/:id/reschedule',
      'PUT /me/contact-preferences',
    ]);
  });

  it.each(ENGAGEMENT)('%s is signed-in only', (name) => {
    expect(contracts[name].auth).toBe('required');
  });

  it.each(ENGAGEMENT)('%s turns a guest away with 401 unauthenticated', async (name) => {
    const c = contracts[name];
    const res = await app.inject({ method: c.method, url: `/v1${urlOf(c.path)}`, payload: c.method === 'GET' || c.method === 'DELETE' ? undefined : {} });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ data: null, error: 'unauthenticated' });
  });

  it('malformed input from a signed-in caller is 422 invalid_input, before the database', async () => {
    for (const [method, url, payload] of [
      ['POST', '/conversations', {}],
      ['POST', '/conversations', { listing_id: 'nope' }],
      ['POST', '/conversations', { listing_id: ZERO, extra: 1 }],
      ['POST', `/conversations/${ZERO}/messages`, { body: 'x'.repeat(4001) }],
      ['POST', `/conversations/${ZERO}/messages`, { attachment_keys: ['a', 'b', 'c', 'd', 'e', 'f'] }],
      ['POST', `/conversations/${ZERO}/messages`, { client_id: 'not-a-uuid' }],
      ['POST', `/conversations/${ZERO}/archive`, {}],
      ['POST', `/conversations/${ZERO}/mute`, { muted: 'yes' }],
      ['POST', `/messages/${ZERO}/report`, { reason: 'because' }],
      ['POST', `/messages/${ZERO}/report`, {}],
      ['PATCH', `/messages/${ZERO}`, {}],
      ['GET', '/conversations/not-a-uuid', undefined],
      ['GET', `/conversations?box=everything`, undefined],
      ['GET', `/conversations?limit=500`, undefined],
      ['GET', `/conversations/${ZERO}/messages?limit=0`, undefined],
      ['POST', `/conversations/${ZERO}/attachment-upload`, { content_type: 'image/png' }],
      ['POST', '/users/not-a-uuid/block', {}],
      // S5.3: viewings
      ['POST', `/listings/${ZERO}/viewings`, {}],
      ['POST', `/listings/${ZERO}/viewings`, { slots: [] }],
      ['POST', `/listings/${ZERO}/viewings`, { slots: [{ starts_at: 'x', ends_at: 'y' }, { starts_at: 'x', ends_at: 'y' }, { starts_at: 'x', ends_at: 'y' }, { starts_at: 'x', ends_at: 'y' }] }],
      ['POST', `/viewings/${ZERO}/confirm`, {}],
      ['POST', `/viewings/${ZERO}/reschedule`, { slots: [] }],
      ['POST', `/viewings/${ZERO}/cancel`, { extra: 1 }],
      ['GET', '/me/viewings', undefined],
      ['GET', '/me/viewings?box=sideways', undefined],
      ['GET', '/viewings/not-a-uuid', undefined],
      // S5.4: contact reveal and analytics
      ['POST', `/listings/${ZERO}/reveal-phone`, { channel: 'sms' }],
      ['POST', `/listings/${ZERO}/reveal-phone`, { extra: 1 }],
      ['POST', '/listing-events', {}],
      ['POST', '/listing-events', { events: [] }],
      ['POST', '/listing-events', { events: [{ listing_id: ZERO, kind: 'reveal' }] }],
      ['POST', '/listing-events', { events: Array.from({ length: 51 }, () => ({ listing_id: ZERO, kind: 'view' })) }],
      ['GET', '/listings/not-a-uuid/analytics', undefined],
      ['GET', `/listings/${ZERO}/analytics?days=abc`, undefined],
    ] as const) {
      const res = await call(ZERO, method, url, payload as object | undefined);
      expect(res.status, `${method} ${url} ${JSON.stringify(payload)}`).toBe(422);
      expect(res.body.error).toBe('invalid_input');
    }
  });
});

describe.skipIf(!hasDatabase)('engagement contracts: two people over HTTP (database)', () => {
  const made = { profiles: [] as string[], listings: [] as string[], conversations: [] as string[] };
  let lister: string;
  let seeker: string;
  let stranger: string;
  let moderator: string;
  let listing: string;
  let sub: string;

  beforeAll(async () => {
    const mk = async (role: 'user' | 'moderator', name: string) => {
      const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: name, role } });
      made.profiles.push(p.id);
      if (role === 'user') await prisma.verification.create({ data: { profile_id: p.id, kind: 'phone', status: 'approved' } });
      return p.id;
    };
    lister = await mk('user', 'HTTP Lister');
    seeker = await mk('user', 'HTTP Seeker');
    stranger = await mk('user', 'HTTP Stranger');
    moderator = await mk('moderator', 'HTTP Moderator');
    const city = await prisma.city.create({ data: { name: `HTTP city ${crypto.randomUUID()}` } });
    sub = (await prisma.subCity.create({ data: { city_id: city.id, name: 'HTTP sub' } })).id;
    listing = await newListing('active');
  });

  async function newListing(status: string): Promise<string> {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO public.listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, published_at, ranked_at, expires_at)
      VALUES ('HTTP two bedroom in Bole', 100000, 'apartment', 'rent', ${sub}::uuid, ${lister}::uuid, ${status}::"ListingStatus", now(), now(), now(), now() + interval '20 days')
      RETURNING id`;
    made.listings.push(rows[0]!.id);
    return rows[0]!.id;
  }

  afterAll(async () => {
    // clean up as the service role; the thread's messages, participants and reports go with the conversation (ON DELETE CASCADE)
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM public.job_outbox WHERE payload ->> 'conversation_id' = ANY(${made.conversations}::text[])`;
      await tx.$executeRaw`DELETE FROM public.audit_logs WHERE entity_id = ANY(${made.conversations}::uuid[]) OR actor_id = ANY(${made.profiles}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.conversations WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.user_blocks WHERE blocker_id = ANY(${made.profiles}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.listings WHERE id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.verifications WHERE profile_id = ANY(${made.profiles}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.profiles WHERE id = ANY(${made.profiles}::uuid[])`;
    });
  });

  it('open -> write -> read -> reply -> edit -> delete, over HTTP, with the unread badge and the header', async () => {
    const opened = await call(seeker, 'POST', '/conversations', { listing_id: listing });
    expect(opened.status).toBe(200);
    expect(opened.body.data.created).toBe(true);
    const id: string = opened.body.data.conversation_id;
    made.conversations.push(id);
    expect((await call(seeker, 'POST', '/conversations', { listing_id: listing })).body.data).toEqual({ conversation_id: id, created: false });
    expect((await call(lister, 'POST', '/conversations', { listing_id: listing })).body.error).toBe('forbidden');

    const clientId = crypto.randomUUID();
    const sent = await call(seeker, 'POST', `/conversations/${id}/messages`, { body: 'Is it still available? Call me 0911639555', client_id: clientId });
    expect(sent.status).toBe(200);
    expect(sent.body.data).toMatchObject({ created: true, hint: 'phone', message: { mine: true, kind: 'text', conversation_id: id } });
    const retry = await call(seeker, 'POST', `/conversations/${id}/messages`, { body: 'Is it still available? Call me 0911639555', client_id: clientId });
    expect(retry.body.data).toMatchObject({ created: false });
    expect(retry.body.data.message.id).toBe(sent.body.data.message.id);

    expect((await call(lister, 'GET', '/me/inbox/unread')).body.data).toEqual({ count: 1 });
    const inbox = await call(lister, 'GET', '/conversations?box=listings');
    expect(inbox.body.data.items).toHaveLength(1);
    expect(inbox.body.data.items[0]).toMatchObject({ id, my_role: 'lister', unread_count: 1, counterpart: { name: 'HTTP Seeker' } });
    const header = await call(lister, 'GET', `/conversations/${id}`);
    expect(header.body.data).toMatchObject({ status: 'open', can_send: true, listing: { id: listing, title: 'HTTP two bedroom in Bole' } });
    expect(JSON.stringify(header.body.data)).not.toMatch(/phone_number|"email"/);

    const page = await call(lister, 'GET', `/conversations/${id}/messages?limit=10`);
    expect(page.body.data.items).toHaveLength(1);
    expect(page.body.data.items[0].mine).toBe(false);
    const read = await call(lister, 'POST', `/conversations/${id}/read`, {});
    expect(read.body.data.last_read_message_id).toBe(sent.body.data.message.id);
    expect((await call(lister, 'GET', '/me/inbox/unread')).body.data).toEqual({ count: 0 });

    const reply = await call(lister, 'POST', `/conversations/${id}/messages`, { body: 'Yes, come on Saturday.' });
    const edited = await call(lister, 'PATCH', `/messages/${reply.body.data.message.id}`, { body: 'Yes, come on Sunday.' });
    expect(edited.body.data.message).toMatchObject({ body: 'Yes, come on Sunday.' });
    expect(edited.body.data.message.edited_at).not.toBeNull();
    expect((await call(seeker, 'PATCH', `/messages/${reply.body.data.message.id}`, { body: 'hijack' })).body.error).toBe('forbidden');
    const gone = await call(lister, 'DELETE', `/messages/${reply.body.data.message.id}`);
    expect(gone.body.data.message).toMatchObject({ deleted: true, body: null });
    expect((await call(seeker, 'POST', `/messages/${sent.body.data.message.id}/hide`, {})).body.data).toEqual({ ok: true });
  });

  it('a stranger and staff get 404 conversation_not_found, never a hint that the thread exists', async () => {
    const opened = await call(seeker, 'POST', '/conversations', { listing_id: listing });
    const id: string = opened.body.data.conversation_id;
    for (const as of [stranger, moderator]) {
      for (const [method, url, payload] of [
        ['GET', `/conversations/${id}`, undefined],
        ['GET', `/conversations/${id}/messages`, undefined],
        ['POST', `/conversations/${id}/messages`, { body: 'hello' }],
        ['POST', `/conversations/${id}/read`, {}],
        ['POST', `/conversations/${id}/mute`, { muted: true }],
        ['POST', `/conversations/${id}/attachment-upload`, { content_type: 'image/png', size_bytes: 10 }],
      ] as const) {
        const res = await call(as, method, url, payload as object | undefined);
        expect(res.status, `${as === stranger ? 'stranger' : 'moderator'} ${method} ${url}`).toBe(404);
        expect(res.body.error).toBe('conversation_not_found');
      }
      expect((await call(as, 'GET', '/conversations')).body.data?.items ?? []).toEqual([]);
    }
  });

  it('a listing that leaves closes the thread (409 conversation_closed); a block closes it both ways (409 conversation_blocked)', async () => {
    const mine = await newListing('active');
    const id: string = (await call(seeker, 'POST', '/conversations', { listing_id: mine })).body.data.conversation_id;
    made.conversations.push(id);
    expect((await call(seeker, 'POST', `/conversations/${id}/messages`, { body: 'hi' })).status).toBe(200);

    await prisma.$queryRaw`SELECT public._transition_listing(${mine}::uuid, 'paused'::"ListingStatus")`;
    const closed = await call(seeker, 'POST', `/conversations/${id}/messages`, { body: 'still there?' });
    expect(closed.status).toBe(409);
    expect(closed.body.error).toBe('conversation_closed');
    expect((await call(seeker, 'GET', `/conversations/${id}`)).body.data).toMatchObject({ status: 'closed', closed_reason: 'paused', can_send: false });
    expect((await call(seeker, 'GET', `/conversations/${id}/messages`)).body.data.items.map((m: { system_code: string | null }) => m.system_code)).toEqual([null, 'listing_unavailable']);
    expect((await call(seeker, 'POST', '/conversations', { listing_id: mine })).body.data).toEqual({ conversation_id: id, created: false });

    await prisma.$queryRaw`SELECT public._transition_listing(${mine}::uuid, 'active'::"ListingStatus")`;
    expect((await call(lister, 'POST', `/users/${seeker}/block`, {})).body.data).toEqual({ ok: true });
    for (const as of [seeker, lister]) {
      const blocked = await call(as, 'POST', `/conversations/${id}/messages`, { body: 'x' });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error).toBe('conversation_blocked');
    }
    expect((await call(lister, 'GET', '/me/blocks')).body.data.items.map((b: { profile_id: string }) => b.profile_id)).toEqual([seeker]);
    expect((await call(seeker, 'GET', '/me/blocks')).body.data.items).toEqual([]);
    expect((await call(lister, 'GET', '/conversations')).body.data.items.map((c: { id: string }) => c.id)).not.toContain(id);
    expect((await call(lister, 'POST', `/users/${lister}/block`, {})).body.error).toBe('cannot_block_self');
    expect((await call(lister, 'DELETE', `/users/${seeker}/block`)).body.data).toEqual({ ok: true });
    expect((await call(seeker, 'POST', `/conversations/${id}/messages`, { body: 'back' })).status).toBe(200);
  });

  it('an image goes through the private bucket: slot -> send -> read as a link', async () => {
    const id: string = (await call(seeker, 'POST', '/conversations', { listing_id: listing })).body.data.conversation_id;
    const slot = await call(seeker, 'POST', `/conversations/${id}/attachment-upload`, { content_type: 'image/jpeg', size_bytes: 2_000_000 });
    expect(slot.status).toBe(200);
    expect(slot.body.data.key).toMatch(new RegExp(`^messages/${id}/[0-9a-f-]{36}\\.jpg$`));
    expect((await call(seeker, 'POST', `/conversations/${id}/attachment-upload`, { content_type: 'application/pdf', size_bytes: 10 })).body.error).toBe('unsupported_format');
    expect((await call(seeker, 'POST', `/conversations/${id}/attachment-upload`, { content_type: 'image/png', size_bytes: 11 * 1024 * 1024 })).body.error).toBe('file_too_large');
    expect((await call(seeker, 'POST', `/conversations/${id}/messages`, { attachment_keys: [`messages/${id}/${crypto.randomUUID()}.jpg`] })).body.error).toBe('attachment_not_uploaded');
    const sent = await call(seeker, 'POST', `/conversations/${id}/messages`, { body: 'the kitchen', attachment_keys: [slot.body.data.key] });
    expect(sent.body.data.message).toMatchObject({ kind: 'image', attachments: [{ key: slot.body.data.key, url: `https://r2.test/get/${slot.body.data.key}` }] });
    const seen = await call(lister, 'GET', `/conversations/${id}/messages`);
    expect(seen.body.data.items.at(-1).attachments[0].url).toBe(`https://r2.test/get/${slot.body.data.key}`);
  });

  it('a report is accepted from the other side only, once', async () => {
    const id: string = (await call(seeker, 'POST', '/conversations', { listing_id: listing })).body.data.conversation_id;
    const msg = await call(seeker, 'POST', `/conversations/${id}/messages`, { body: 'send money first' });
    const mid: string = msg.body.data.message.id;
    expect(msg.body.data.hint).toBe('payment');
    expect((await call(seeker, 'POST', `/messages/${mid}/report`, { reason: 'scam' })).body.error).toBe('cannot_report_own_message');
    const a = await call(lister, 'POST', `/messages/${mid}/report`, { reason: 'scam', note: 'asks for money' });
    expect(a.status).toBe(200);
    expect((await call(lister, 'POST', `/messages/${mid}/report`, { reason: 'scam' })).body.data.report_id).toBe(a.body.data.report_id);
    expect((await call(stranger, 'POST', `/messages/${mid}/report`, { reason: 'spam' })).body.error).toBe('message_not_found');
  });
});

describe.skipIf(!hasDatabase)('viewings over HTTP (database)', () => {
  const made = { profiles: [] as string[], listings: [] as string[] };
  let lister: string;
  let seeker: string;
  let stranger: string;
  let moderator: string;
  let listing: string;

  beforeAll(async () => {
    const mk = async (role: 'user' | 'moderator', name: string) => {
      const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: name, role } });
      made.profiles.push(p.id);
      if (role === 'user') await prisma.verification.create({ data: { profile_id: p.id, kind: 'phone', status: 'approved' } });
      return p.id;
    };
    lister = await mk('user', 'View Lister');
    seeker = await mk('user', 'View Seeker');
    stranger = await mk('user', 'View Stranger');
    moderator = await mk('moderator', 'View Moderator');
    const city = await prisma.city.create({ data: { name: `View city ${crypto.randomUUID()}` } });
    const sub = (await prisma.subCity.create({ data: { city_id: city.id, name: 'View sub' } })).id;
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO public.listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, published_at, ranked_at, expires_at, lat, lng)
      VALUES ('View two bedroom in Bole', 100000, 'apartment', 'rent', ${sub}::uuid, ${lister}::uuid, 'active', now(), now(), now(), now() + interval '20 days', 9.0123456, 38.7654321)
      RETURNING id`;
    listing = rows[0]!.id;
    made.listings.push(listing);
  });

  afterAll(async () => {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM public.job_outbox WHERE payload ->> 'recipient_id' = ANY(${made.profiles}::text[])`;
      await tx.$executeRaw`DELETE FROM public.audit_logs WHERE actor_id = ANY(${made.profiles}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.viewings WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.conversations WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.listings WHERE id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.verifications WHERE profile_id = ANY(${made.profiles}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.profiles WHERE id = ANY(${made.profiles}::uuid[])`;
    });
  });

  const slot = (hours: number) => {
    const start = new Date(Math.floor((Date.now() + hours * 3_600_000) / 1000) * 1000);
    return { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 30 * 60_000).toISOString() };
  };

  it('request -> list -> confirm -> the pin and the calendar appear only now, over HTTP', async () => {
    const a = slot(24);
    const b = slot(48);
    const asked = await call(seeker, 'POST', `/listings/${listing}/viewings`, { slots: [b, a], note: 'After work' });
    expect(asked.status).toBe(200);
    expect(asked.body.data.viewing).toMatchObject({ status: 'requested', my_role: 'seeker', location: null, meeting_note: null, seeker_note: 'After work' });
    const id: string = asked.body.data.viewing.id;
    expect(asked.body.data.viewing.slots.map((s: { starts_at: string }) => s.starts_at)).toEqual([a.starts_at, b.starts_at]);

    // a second open viewing on the same listing, a slot that is too soon, the lister's own listing
    expect((await call(seeker, 'POST', `/listings/${listing}/viewings`, { slots: [slot(48)] })).body.error).toBe('viewing_already_open');
    expect((await call(stranger, 'POST', `/listings/${listing}/viewings`, { slots: [slot(1)] })).body.error).toBe('viewing_slot_too_soon');
    expect((await call(stranger, 'POST', `/listings/${listing}/viewings`, { slots: [slot(24 * 40)] })).body.error).toBe('viewing_slot_too_far');
    expect((await call(lister, 'POST', `/listings/${listing}/viewings`, { slots: [slot(24)] })).body.error).toBe('forbidden');

    // BEFORE: no pin anywhere in what the seeker can read, and no calendar
    const before = await call(seeker, 'GET', `/viewings/${id}`);
    expect(before.body.data.viewing.location).toBeNull();
    expect(JSON.stringify(before.body.data)).not.toContain('9.0123');
    expect((await call(seeker, 'GET', `/viewings/${id}/calendar`)).body.error).toBe('viewing_not_confirmed');

    const inbox = await call(lister, 'GET', '/me/viewings?box=received&status=open');
    expect(inbox.body.data.items.map((v: { id: string }) => v.id)).toEqual([id]);
    expect(inbox.body.data.items[0]).toMatchObject({ awaiting_me: true, can: { confirm: true, decline: true, reschedule: true } });

    // the seeker cannot confirm their own request; the lister can, with a note
    expect((await call(seeker, 'POST', `/viewings/${id}/confirm`, { starts_at: a.starts_at })).body.error).toBe('viewing_not_your_turn');
    expect((await call(lister, 'POST', `/viewings/${id}/confirm`, { starts_at: slot(5).starts_at })).body.error).toBe('viewing_slot_not_offered');
    const ok = await call(lister, 'POST', `/viewings/${id}/confirm`, { starts_at: a.starts_at, meeting_note: 'Ring the bell at gate 2' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.viewing).toMatchObject({ status: 'confirmed', confirmed_slot: { starts_at: a.starts_at } });

    // AFTER: the pin, the note and the calendar file
    const after = await call(seeker, 'GET', `/viewings/${id}`);
    expect(after.body.data.viewing.location).toMatchObject({ lat: 9.0123456, lng: 38.7654321 });
    expect(after.body.data.viewing.meeting_note).toBe('Ring the bell at gate 2');
    expect(after.body.data.viewing.events.map((e: { event: string }) => e.event)).toEqual(['requested', 'confirmed']);
    const cal = await call(seeker, 'GET', `/viewings/${id}/calendar`);
    expect(cal.body.data.content_type).toBe('text/calendar');
    expect(cal.body.data.ics).toContain('BEGIN:VEVENT');
    expect(cal.body.data.ics).toContain('GEO:9.012346;38.765432');

    // a stranger and staff learn nothing of it
    for (const who of [stranger, moderator]) {
      const res = await call(who, 'GET', `/viewings/${id}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('viewing_not_found');
    }
    expect((await call(stranger, 'GET', `/viewings/${id}/calendar`)).body.error).toBe('viewing_not_found');

    // the seeker cancels; the pin goes with it
    const gone = await call(seeker, 'POST', `/viewings/${id}/cancel`, { reason: 'Found another place' });
    expect(gone.body.data.viewing).toMatchObject({ status: 'cancelled', location: null, cancel_reason: 'Found another place' });
    expect((await call(seeker, 'POST', `/viewings/${id}/cancel`, {})).status).toBe(409);
  });

  it('the thread carries the cards: a viewing card per step, rendered from the live viewing', async () => {
    const asked = await call(stranger, 'POST', `/listings/${listing}/viewings`, { slots: [slot(30)] });
    const id: string = asked.body.data.viewing.id;
    const conv: string = asked.body.data.conversation_id;
    const lister1 = await call(lister, 'POST', `/viewings/${id}/reschedule`, { slots: [slot(50)], note: 'Mornings suit me' });
    expect(lister1.body.data.viewing.status).toBe('rescheduled');
    const msgs = await call(stranger, 'GET', `/conversations/${conv}/messages?limit=20`);
    const cards = msgs.body.data.items.filter((m: { kind: string }) => m.kind === 'viewing');
    expect(cards.map((c: { system_vars: { event: string } }) => c.system_vars.event)).toEqual(['requested', 'rescheduled']);
    expect(cards.every((c: { viewing: { status: string } }) => c.viewing.status === 'rescheduled')).toBe(true);
    expect(cards[0].viewing).toMatchObject({ my_role: 'seeker', awaiting_me: true, location: null });
  });
});

describe.skipIf(!hasDatabase)('contact reveal and analytics over HTTP (database)', () => {
  const made = { profiles: [] as string[], listings: [] as string[], plans: [] as string[] };
  let lister: string;
  let seeker: string;
  let unverified: string;
  let moderator: string;
  let listing: string;
  // a number no other run (or row) holds: `profiles.phone_number` is unique
  const PHONE = `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

  beforeAll(async () => {
    const mk = async (role: 'user' | 'moderator', name: string, phone = true) => {
      const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: name, role } });
      made.profiles.push(p.id);
      if (role === 'user' && phone) await prisma.verification.create({ data: { profile_id: p.id, kind: 'phone', status: 'approved' } });
      return p.id;
    };
    lister = await mk('user', 'Reveal Lister');
    seeker = await mk('user', 'Reveal Seeker');
    unverified = await mk('user', 'Reveal Unverified', false);
    moderator = await mk('moderator', 'Reveal Moderator');
    await prisma.$executeRaw`UPDATE public.profiles SET phone_number = ${PHONE} WHERE id = ${lister}::uuid`;
    const city = await prisma.city.create({ data: { name: `Reveal city ${crypto.randomUUID()}` } });
    const sub = (await prisma.subCity.create({ data: { city_id: city.id, name: 'Reveal sub' } })).id;
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO public.listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, published_at, ranked_at, expires_at)
      VALUES ('Reveal two bedroom in Bole', 20000, 'apartment', 'rent', ${sub}::uuid, ${lister}::uuid, 'active', now(), now(), now(), now() + interval '20 days')
      RETURNING id`;
    listing = rows[0]!.id;
    made.listings.push(listing);
  });

  afterAll(async () => {
    await prisma.$transaction(async (tx) => {
      // as the connecting superuser: no application role may delete a `contact_reveals` row since S7.1
      await tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
      await tx.$executeRaw`DELETE FROM public.listing_daily_stats WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.contact_reveals WHERE listing_id = ANY(${made.listings}::uuid[])`;
      // `listing_events` is append only (no role may delete a row) and has no foreign key, so this run's few events stay as orphans.
      await tx.$executeRaw`DELETE FROM public.audit_logs WHERE actor_id = ANY(${made.profiles}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.listings WHERE id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.verifications WHERE profile_id = ANY(${made.profiles}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.profiles WHERE id = ANY(${made.profiles}::uuid[])`;
    });
  });

  it('the number is in no listing read; only revealPhone gives it, to a signed-in verified member, and it is logged', async () => {
    // the public mobile feed carries no number, even for a 20,000 ETB listing (the v1 rule gave it to everything under 40,000)
    const rows = await prisma.$queryRaw<Array<{ owner_phone: string | null }>>`SELECT owner_phone FROM public.mobile_listings WHERE id = ${listing}::uuid`;
    expect(rows).toEqual([{ owner_phone: null }]);

    const shown = await call(seeker, 'POST', `/listings/${listing}/reveal-phone`, {});
    expect(shown.status).toBe(200);
    expect(shown.body.data).toEqual({ phone: PHONE, telegram_username: null, channels: ['phone', 'whatsapp'], channel: 'phone', reveals_left: 19 });
    // the page's own read names the channels, never a value
    expect((await call(seeker, 'GET', `/listings/${listing}/contact-channels`)).body.data).toEqual({ channels: ['phone', 'whatsapp'] });
    // a Telegram choice with no username is refused by the door, and the member's own preferences read back
    expect((await call(lister, 'PUT', '/me/contact-preferences', { channels: ['telegram'] })).body.error).toBe('telegram_username_required');
    expect((await call(lister, 'GET', '/me/contact-preferences')).body.data).toMatchObject({ channels: ['phone', 'whatsapp'], telegram_username: null });
    expect((await call(moderator, 'PUT', '/me/contact-preferences', { channels: [] })).body.error).toBe('forbidden');
    const again = await call(seeker, 'POST', `/listings/${listing}/reveal-phone`, { channel: 'whatsapp' });
    expect(again.body.data).toMatchObject({ channel: 'whatsapp', reveals_left: 19 });

    expect((await call(unverified, 'POST', `/listings/${listing}/reveal-phone`, {})).body.error).toBe('phone_not_verified');
    expect((await call(lister, 'POST', `/listings/${listing}/reveal-phone`, {})).body.error).toBe('forbidden');
    expect((await call(moderator, 'POST', `/listings/${listing}/reveal-phone`, {})).body.error).toBe('forbidden');
    expect((await call(seeker, 'POST', `/listings/${ZERO}/reveal-phone`, {})).body.error).toBe('listing_not_found');
    const guest = await call(null, 'POST', `/listings/${listing}/reveal-phone`, {});
    expect(guest.status).toBe(401);
    expect(await prisma.$queryRaw`SELECT 1 FROM public.contact_reveals WHERE listing_id = ${listing}::uuid`).toHaveLength(2);
  });

  it('events in, counters out: the lister sees counts only, a seeker cannot read them', async () => {
    const sent = await call(seeker, 'POST', '/listing-events', {
      events: [
        { listing_id: listing, kind: 'impression', session_id: crypto.randomUUID() },
        { listing_id: listing, kind: 'view', session_id: crypto.randomUUID() },
      ],
    });
    expect(sent.body.data).toEqual({ recorded: 2 });
    // the lister's own view is ignored
    expect((await call(lister, 'POST', '/listing-events', { events: [{ listing_id: listing, kind: 'view' }] })).body.data).toEqual({ recorded: 0 });

    await prisma.$queryRaw`SELECT * FROM public._stats_rollup(2)`;
    const stats = await call(lister, 'GET', '/me/listing-stats');
    expect(stats.status).toBe(200);
    expect(stats.body.data.plan_analytics).toBe(false);
    const mine = stats.body.data.items.find((i: { listing_id: string }) => i.listing_id === listing);
    expect(mine.d30).toMatchObject({ impressions: 1, views: 1, reveals: 1 });

    const detail = await call(lister, 'GET', `/listings/${listing}/analytics`);
    expect(detail.body.data).toMatchObject({ plan_analytics: false, trend: null });
    expect(detail.body.data.totals.lifetime).toMatchObject({ impressions: 1, views: 1, reveals: 1 });
    expect((await call(seeker, 'GET', `/listings/${listing}/analytics`)).body.error).toBe('forbidden');
    expect((await call(moderator, 'GET', '/me/listing-stats')).body.error).toBe('forbidden');
    expect((await call(lister, 'GET', `/listings/${listing}/analytics?days=45`)).status).toBe(422);
  });
});
