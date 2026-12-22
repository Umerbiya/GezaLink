/**
 * S7.1 IDOR sweep: every `:id` endpoint, called with a SECOND person's session on someone else's id.
 *
 * Without a database: the sweep's table covers every contract whose path takes an id, minus the few that are meant to be called on
 * another person's object (a public listing a seeker offers on, a profile's badges, a lister card, blocking a person, a slug check),
 * so a new `:id` contract that nobody adds here fails the run.
 *
 * With one (`DATABASE_URL` of a database built through every migration): a lister with an active and a draft listing, a seeker with a
 * conversation, a message, an offer, a viewing, an order with a payment and a receipt, an invoice, a saved search and a notification,
 * and a boost on the lister's listing. A stranger (an active, phone-verified `user`) then calls every endpoint on those ids. Each call
 * must be refused with 403 `forbidden` or 404 `*_not_found` and carry no data, or (the three v1 routes that answer `ok` whatever the
 * id, and DELETE of a saved search) change nothing; and after the sweep every object is exactly as it was.
 *
 * The identity hook is replaced by one that reads `x-test-user` (as `engagement-contracts.test.ts` does).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CONTRACT_NAMES, contracts, type ContractName } from '@Gezalink/core-sdk/contracts';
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
    // every object "exists", so a refusal can only come from ownership, never from a missing upload
    storageObjectExists: async () => true,
    storageObjectSize: async () => 1024,
    deleteStorageObjects: async () => undefined,
  };
});

const hasDatabase = Boolean(process.env.DATABASE_URL);

/** Contracts whose `:id` is, by design, another person's object: the caller acts as a seeker or reads public facts. */
const NOT_OWNED: ReadonlySet<ContractName> = new Set<ContractName>([
  'engagement.submitOffer', // a seeker offers on someone else's public listing
  'engagement.requestViewing',
  'engagement.revealPhone',
  'engagement.getListingContactChannels', // names of the channels a live listing's lister offers
  'engagement.blockUser', // the id is the person blocked
  'engagement.unblockUser',
  'identity.getListingLister', // the public lister card
  'identity.getProfileBadges',
  'identity.isAgencySlugAvailable',
]);

interface Ids {
  listing: string; // active, the lister's
  draft: string; // draft, the lister's
  media: string; // a photo of the draft
  conversation: string;
  message: string;
  offer: string;
  viewing: string;
  order: string;
  invoice: string;
  boost: string;
  savedSearch: string;
  notification: string;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
interface Probe {
  name: string;
  method: Method;
  url: (ids: Ids) => string;
  body?: (ids: Ids) => object;
  /** A v1 route that answers `ok` for any id: what it must leave untouched is checked after the sweep instead. */
  noop?: boolean;
}

const later = (hours: number) => {
  const start = new Date(Math.floor((Date.now() + hours * 3_600_000) / 1000) * 1000);
  return { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 30 * 60_000).toISOString() };
};

/** One valid call per contract, so the request reaches the service (a 422 would prove nothing). */
const CONTRACT_PROBES: Partial<Record<ContractName, { body?: (ids: Ids) => object; query?: string; id?: (ids: Ids) => Record<string, string> }>> = {
  'billing.applyBoost': { id: (i) => ({ id: i.listing }), body: () => ({ kind: 'premium', duration_days: 7 }) },
  'billing.buyBoost': { id: (i) => ({ id: i.listing }), body: () => ({ product_id: '00000000-0000-4000-8000-000000000001' }) },
  'billing.cancelBoost': { id: (i) => ({ id: i.boost }), body: () => ({}) },
  'billing.getBoostPlan': { id: (i) => ({ id: i.listing }) },
  'billing.cancelOrder': { id: (i) => ({ id: i.order }), body: () => ({}) },
  'billing.getOrder': { id: (i) => ({ id: i.order }) },
  'billing.getPaymentInstructions': { id: (i) => ({ id: i.order }) },
  'billing.requestReceiptUpload': { id: (i) => ({ id: i.order }), body: () => ({ content_type: 'image/jpeg', size_bytes: 1000 }) },
  'billing.submitReceipt': {
    id: (i) => ({ id: i.order }),
    body: (i) => ({ storage_key: `receipts/${i.order}/stranger.jpg`, sha256: 'b'.repeat(64), payer_name: 'Stranger', paid_at: new Date().toISOString() }),
  },
  'billing.getInvoiceDownload': { id: (i) => ({ id: i.invoice }), query: '?locale=en' },
  'engagement.acceptOffer': { id: (i) => ({ id: i.offer }), body: () => ({}) },
  'engagement.counterOffer': { id: (i) => ({ id: i.offer }), body: () => ({ amount: 96_000 }) },
  'engagement.declineOffer': { id: (i) => ({ id: i.offer }), body: () => ({}) },
  'engagement.getOffer': { id: (i) => ({ id: i.offer }) },
  'engagement.rescindOffer': { id: (i) => ({ id: i.offer }), body: () => ({}) },
  'engagement.withdrawOffer': { id: (i) => ({ id: i.offer }), body: () => ({}) },
  'engagement.cancelViewing': { id: (i) => ({ id: i.viewing }), body: () => ({}) },
  'engagement.completeViewing': { id: (i) => ({ id: i.viewing }), body: () => ({}) },
  'engagement.confirmViewing': { id: (i) => ({ id: i.viewing }), body: () => ({ starts_at: later(48).starts_at }) },
  'engagement.declineViewing': { id: (i) => ({ id: i.viewing }), body: () => ({}) },
  'engagement.getViewing': { id: (i) => ({ id: i.viewing }) },
  'engagement.getViewingCalendar': { id: (i) => ({ id: i.viewing }) },
  'engagement.markViewingNoShow': { id: (i) => ({ id: i.viewing }), body: () => ({}) },
  'engagement.rescheduleViewing': { id: (i) => ({ id: i.viewing }), body: () => ({ slots: [later(72)] }) },
  'engagement.deleteMessage': { id: (i) => ({ id: i.message }) },
  'engagement.editMessage': { id: (i) => ({ id: i.message }), body: () => ({ body: 'hijacked' }) },
  'engagement.hideMessage': { id: (i) => ({ id: i.message }), body: () => ({}) },
  'engagement.reportMessage': { id: (i) => ({ id: i.message }), body: () => ({ reason: 'spam' }) },
  'engagement.getConversation': { id: (i) => ({ id: i.conversation }) },
  'engagement.listMessages': { id: (i) => ({ id: i.conversation }) },
  'engagement.markRead': { id: (i) => ({ id: i.conversation }), body: () => ({}) },
  'engagement.requestAttachmentUpload': { id: (i) => ({ id: i.conversation }), body: () => ({ content_type: 'image/jpeg', size_bytes: 1000 }) },
  'engagement.sendMessage': { id: (i) => ({ id: i.conversation }), body: () => ({ body: 'a stranger writes in' }) },
  'engagement.setArchived': { id: (i) => ({ id: i.conversation }), body: () => ({ archived: true }) },
  'engagement.setMuted': { id: (i) => ({ id: i.conversation }), body: () => ({ muted: true }) },
  'engagement.getListingAnalytics': { id: (i) => ({ id: i.listing }) },
  'listings.addMedia': { id: (i) => ({ id: i.draft }), body: (i) => ({ storage_url: `listings/${i.draft}/stranger.webp` }) },
  'listings.archive': { id: (i) => ({ id: i.listing }), body: () => ({}) },
  'listings.cancelSubmission': { id: (i) => ({ id: i.draft }), body: () => ({}) },
  'listings.close': { id: (i) => ({ id: i.listing }), body: () => ({ outcome: 'rented' }) },
  'listings.deleteMedia': { id: (i) => ({ id: i.draft, media_id: i.media }) },
  'listings.getChecks': { id: (i) => ({ id: i.draft }) },
  'listings.getMine': { id: (i) => ({ id: i.draft }) },
  'listings.getSubmitPlan': { id: (i) => ({ id: i.draft }) },
  'listings.listMedia': { id: (i) => ({ id: i.draft }) },
  'listings.pause': { id: (i) => ({ id: i.listing }), body: () => ({}) },
  'listings.previewChecks': { id: (i) => ({ id: i.draft }), body: () => ({}) },
  'listings.reopen': { id: (i) => ({ id: i.listing }), body: () => ({}) },
  'listings.renew': { id: (i) => ({ id: i.listing }), body: () => ({}) },
  'listings.requestVideo': { id: (i) => ({ id: i.draft }), body: () => ({ content_type: 'video/mp4', size_bytes: 1000 }) },
  'listings.resume': { id: (i) => ({ id: i.listing }), body: () => ({}) },
  'listings.setMediaOrder': { id: (i) => ({ id: i.draft }), body: (i) => ({ ids: [i.media] }) },
  'listings.setPrimaryMedia': { id: (i) => ({ id: i.draft, media_id: i.media }), body: () => ({}) },
  'listings.submit': { id: (i) => ({ id: i.draft }), body: () => ({}) },
  'listings.update': { id: (i) => ({ id: i.draft }), body: () => ({ title: 'A stranger renamed this listing' }) },
};

const OWNED_ID_CONTRACTS = CONTRACT_NAMES.filter((n) => contracts[n].path.includes(':') && !NOT_OWNED.has(n));

const fill = (path: string, params: Record<string, string>) => path.replace(/:([a-z_]+)/g, (_, k: string) => params[k] ?? `<${k}>`);

const PROBES: Probe[] = [
  ...OWNED_ID_CONTRACTS.map((name): Probe => {
    const c = contracts[name];
    const p = CONTRACT_PROBES[name];
    return {
      name,
      method: c.method as Method,
      url: (ids) => fill(c.path, p?.id?.(ids) ?? {}) + (p?.query ?? ''),
      body: c.method === 'GET' || c.method === 'DELETE' ? undefined : (ids) => p?.body?.(ids) ?? {},
    };
  }),
  // the v1 RPC surface the installed apps still call (`src/rpc/http-map.ts`) and the direct reads (`routes/v1/direct-reads.ts`)
  // answers 200 with `data: null` for an id that is not the caller's (the v1 function returns NULL): no data is the refusal
  { name: 'v1 owner_get_listing', method: 'GET', url: (i) => `/owner/listings/${i.draft}`, noop: true },
  {
    name: 'v1 owner_update_listing',
    method: 'PATCH',
    url: (i) => `/owner/listings/${i.draft}`,
    body: () => ({
      p_title: 'A stranger renamed this listing', p_description: 'd'.repeat(60), p_price: 1, p_property_type: 'apartment', p_purpose: 'rent',
      p_sub_city_id: '00000000-0000-4000-8000-000000000001',
    }),
  },
  { name: 'v1 owner_delete_listing', method: 'DELETE', url: (i) => `/owner/listings/${i.draft}` },
  { name: 'v1 owner_list_media', method: 'GET', url: (i) => `/owner/listings/${i.draft}/media` },
  { name: 'v1 mark_notification_read', method: 'POST', url: (i) => `/notifications/${i.notification}/read`, body: () => ({}), noop: true },
  { name: 'v1 delete_notification', method: 'DELETE', url: (i) => `/notifications/${i.notification}`, noop: true },
  { name: 'saved-search patch', method: 'PATCH', url: (i) => `/saved-searches/${i.savedSearch}`, body: () => ({ filters: { hijacked: true } }) },
  { name: 'saved-search delete', method: 'DELETE', url: (i) => `/saved-searches/${i.savedSearch}`, noop: true },
];

describe('IDOR sweep: the table (no database)', () => {
  it('has a valid probe for every contract whose :id is the caller\'s own object', () => {
    const missing = OWNED_ID_CONTRACTS.filter((n) => !CONTRACT_PROBES[n]);
    expect(missing, 'add a probe for each new :id contract, or list it in NOT_OWNED with the reason').toEqual([]);
    const stale = Object.keys(CONTRACT_PROBES).filter((n) => !OWNED_ID_CONTRACTS.includes(n as ContractName));
    expect(stale).toEqual([]);
  });

  it('NOT_OWNED names only real :id contracts', () => {
    for (const n of NOT_OWNED) expect(contracts[n].path, n).toContain(':');
  });
});

let app: FastifyInstance;

beforeAll(async () => {
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  const { build } = await import('../server.ts');
  app = build();
  await app.ready();
}, 180_000);
afterAll(async () => {
  await app?.close();
});

type Res = { status: number; body: { data: any; error: string | null; message?: string } };
const call = async (as: string, method: Method, url: string, payload?: object): Promise<Res> => {
  const res = await app.inject({ method, url: `/v1${url}`, headers: { 'x-test-user': as }, payload });
  let body: Res['body'];
  try {
    body = res.json();
  } catch {
    body = { data: res.body, error: null };
  }
  return { status: res.statusCode, body };
};

describe.skipIf(!hasDatabase)('IDOR sweep: a second user on every :id endpoint (database)', () => {
  const made = { profiles: [] as string[], listings: [] as string[], cities: [] as string[], entitlements: [] as string[] };
  let lister: string;
  let seeker: string;
  let stranger: string;
  const ids = {} as Ids;

  const snapshot = async () =>
    prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT
        (SELECT status::text FROM public.listings WHERE id = ${ids.listing}::uuid) AS listing,
        (SELECT row_to_json(l)::text FROM (SELECT status, title, deleted_at FROM public.listings WHERE id = ${ids.draft}::uuid) l) AS draft,
        (SELECT json_agg(m ORDER BY m.id)::text FROM (SELECT id, is_primary, sort_order FROM public.listing_media WHERE listing_id = ${ids.draft}::uuid) m) AS media,
        (SELECT count(*)::int FROM public.listing_media WHERE listing_id = ${ids.draft}::uuid) AS media_count,
        (SELECT count(*)::int FROM public.messages WHERE conversation_id = ${ids.conversation}::uuid) AS messages,
        (SELECT row_to_json(m)::text FROM (SELECT body, edited_at, deleted_at FROM public.messages WHERE id = ${ids.message}::uuid) m) AS message,
        (SELECT count(*)::int FROM public.message_reports WHERE message_id = ${ids.message}::uuid) AS reports,
        (SELECT count(*)::int FROM public.message_hides WHERE message_id = ${ids.message}::uuid) AS hides,
        (SELECT json_agg(p ORDER BY p.profile_id)::text FROM (SELECT profile_id, archived, muted, last_read_message_id FROM public.conversation_participants WHERE conversation_id = ${ids.conversation}::uuid) p) AS participants,
        (SELECT row_to_json(o)::text FROM (SELECT status, amount, last_actor_id FROM public.offers WHERE id = ${ids.offer}::uuid) o) AS offer,
        (SELECT row_to_json(v)::text FROM (SELECT status, confirmed_slot, proposed_slots FROM public.viewings WHERE id = ${ids.viewing}::uuid) v) AS viewing,
        (SELECT status::text FROM public.orders WHERE id = ${ids.order}::uuid) AS order_status,
        (SELECT count(*)::int FROM public.payments WHERE order_id = ${ids.order}::uuid) AS payments,
        (SELECT status::text FROM public.listing_boosts WHERE id = ${ids.boost}::uuid) AS boost,
        (SELECT filters::text FROM public.saved_searches WHERE id = ${ids.savedSearch}::uuid) AS saved_search,
        (SELECT is_read FROM public.in_app_notifications WHERE id = ${ids.notification}::uuid) AS notification_read`;

  beforeAll(async () => {
    if (!hasDatabase) return;
    const mk = async (name: string) => {
      const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: name, role: 'user' } });
      made.profiles.push(p.id);
      await prisma.verification.create({ data: { profile_id: p.id, kind: 'phone', status: 'approved' } });
      return p.id;
    };
    lister = await mk('IDOR Lister');
    seeker = await mk('IDOR Seeker');
    stranger = await mk('IDOR Stranger');
    const city = await prisma.city.create({ data: { name: `IDOR city ${crypto.randomUUID()}` } });
    made.cities.push(city.id);
    const sub = (await prisma.subCity.create({ data: { city_id: city.id, name: 'IDOR sub' } })).id;
    const listing = async (status: string) => {
      const rows = await prisma.$queryRaw<Array<{ id: string }>>`
        INSERT INTO public.listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, published_at, ranked_at, expires_at)
        VALUES ('IDOR two bedroom in Bole', 100000, 'apartment', 'rent', ${sub}::uuid, ${lister}::uuid, ${status}::"ListingStatus", now(),
                CASE WHEN ${status} = 'active' THEN now() END, CASE WHEN ${status} = 'active' THEN now() END, CASE WHEN ${status} = 'active' THEN now() + interval '20 days' END)
        RETURNING id`;
      made.listings.push(rows[0]!.id);
      await prisma.$executeRaw`INSERT INTO public.property_metadata (id) VALUES (${rows[0]!.id}::uuid)`;
      return rows[0]!.id;
    };
    ids.listing = await listing('active');
    ids.draft = await listing('draft');
    ids.media = (
      await prisma.$queryRaw<Array<{ id: string }>>`
        INSERT INTO public.listing_media (listing_id, storage_url, watermark_status, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status)
        VALUES (${ids.draft}::uuid, ${`listings/${ids.draft}/a.webp`}, 'applied', 'owner_upload', true, 0, ${lister}::uuid, 'image', 'r2', 'ready') RETURNING id`
    )[0]!.id;

    // the seeker's side, through the real endpoints
    const opened = await call(seeker, 'POST', '/conversations', { listing_id: ids.listing });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    ids.conversation = opened.body.data.conversation_id;
    const sent = await call(seeker, 'POST', `/conversations/${ids.conversation}/messages`, { body: 'Is it still available?' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    ids.message = sent.body.data.message.id;
    const offered = await call(seeker, 'POST', `/listings/${ids.listing}/offers`, { amount: 95_000, move_in_date: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10), lease_term_months: 12 });
    expect(offered.status, JSON.stringify(offered.body)).toBe(200);
    ids.offer = offered.body.data.offer.id;
    const asked = await call(seeker, 'POST', `/listings/${ids.listing}/viewings`, { slots: [later(48)] });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    ids.viewing = asked.body.data.viewing.id;

    // the money rows, as the connecting superuser (the doors that make them are tested in their own suites)
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
      ids.order = (
        await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.orders (user_id, reference, subtotal, vat_amount, total, expires_at)
          VALUES (${seeker}::uuid, ${Array.from({ length: 6 }, () => '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 32)]).join('')}, 870, 130, 1000, now() + interval '2 days') RETURNING id`
      )[0]!.id;
      const pay = (
        await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.payments (order_id, provider, amount, status) VALUES (${ids.order}::uuid, 'manual_bank', 1000, 'pending') RETURNING id`
      )[0]!.id;
      await tx.$executeRaw`
        INSERT INTO public.payment_receipts (payment_id, storage_key, sha256, payer_name, paid_at)
        VALUES (${pay}::uuid, ${`receipts/${ids.order}/r.jpg`}, ${'c'.repeat(64)}, 'Seeker', now())`;
      const seq = 900_000 + Math.floor(Math.random() * 99_999);
      const year = new Date().getUTCFullYear();
      ids.invoice = (
        await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.invoices (order_id, user_id, year, seq, number, buyer_name, seller, lines, vat_rate, subtotal, vat_amount, total, pdf_key_en, pdf_key_am)
          VALUES (${ids.order}::uuid, ${seeker}::uuid, ${year}, ${seq}, ${`GZ-INV-${year}-${String(seq).padStart(6, '0')}`}, 'Seeker', '{}'::jsonb, '[]'::jsonb,
                  0.15, 870, 130, 1000, 'invoices/x.en.pdf', 'invoices/x.am.pdf')
          RETURNING id`
      )[0]!.id;
      const ent = (
        await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.entitlements (user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at)
          VALUES (${lister}::uuid, 'boost_premium', 7, 'grant', 'consumed', ${ids.listing}::uuid, now()) RETURNING id`
      )[0]!.id;
      made.entitlements.push(ent);
      ids.boost = (
        await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.listing_boosts (listing_id, kind, entitlement_id, starts_at, ends_at, duration_days, status)
          VALUES (${ids.listing}::uuid, 'premium', ${ent}::uuid, now(), now() + interval '7 days', 7, 'active') RETURNING id`
      )[0]!.id;
      ids.savedSearch = (
        await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.saved_searches (profile_id, name, filters) VALUES (${seeker}::uuid, 'IDOR', '{"purpose":"rent"}'::jsonb) RETURNING id`
      )[0]!.id;
      ids.notification = (
        await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.in_app_notifications (recipient_id, template_id, title, body, payload)
          VALUES (${seeker}::uuid, 'idor.test', 'IDOR', 'IDOR', '{}'::jsonb) RETURNING id`
      )[0]!.id;
    });
  }, 120_000);

  afterAll(async () => {
    if (!hasDatabase || made.profiles.length === 0) return;
    // the money tables keep no DELETE grant for any application role (S7.1), and the ledger and invoices refuse it: the connecting
    // superuser cleans up with triggers off, only this suite's own rows
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      const p = made.profiles;
      await tx.$executeRaw`DELETE FROM public.job_outbox WHERE payload ->> 'listing_id' = ANY(${made.listings}::text[]) OR payload ->> 'conversation_id' = ${ids.conversation ?? ''}
                                  OR payload ->> 'recipient_id' = ANY(${p}::text[]) OR payload ->> 'profile_id' = ANY(${p}::text[])`;
      await tx.$executeRaw`DELETE FROM public.audit_logs WHERE actor_id = ANY(${p}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.in_app_notifications WHERE recipient_id = ANY(${p}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.saved_searches WHERE profile_id = ANY(${p}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.listing_boosts WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.entitlement_ledger WHERE entitlement_id IN (SELECT id FROM public.entitlements WHERE user_id = ANY(${p}::uuid[]))`;
      await tx.$executeRaw`DELETE FROM public.entitlements WHERE user_id = ANY(${p}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.invoices WHERE user_id = ANY(${p}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.payment_receipts WHERE payment_id IN (SELECT id FROM public.payments WHERE order_id IN (SELECT id FROM public.orders WHERE user_id = ANY(${p}::uuid[])))`;
      await tx.$executeRaw`DELETE FROM public.payments WHERE order_id IN (SELECT id FROM public.orders WHERE user_id = ANY(${p}::uuid[]))`;
      await tx.$executeRaw`DELETE FROM public.order_items WHERE order_id IN (SELECT id FROM public.orders WHERE user_id = ANY(${p}::uuid[]))`;
      await tx.$executeRaw`DELETE FROM public.orders WHERE user_id = ANY(${p}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.offer_events WHERE offer_id IN (SELECT id FROM public.offers WHERE listing_id = ANY(${made.listings}::uuid[]))`;
      await tx.$executeRaw`DELETE FROM public.offers WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.viewing_events WHERE viewing_id IN (SELECT id FROM public.viewings WHERE listing_id = ANY(${made.listings}::uuid[]))`;
      await tx.$executeRaw`DELETE FROM public.viewings WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.conversations WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.listing_reports WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.listing_media WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.listing_price_history WHERE listing_id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.property_metadata WHERE id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.listings WHERE id = ANY(${made.listings}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.verifications WHERE profile_id = ANY(${p}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.notification_logs WHERE recipient::text = ANY(${p}::text[])`;
      await tx.$executeRaw`DELETE FROM public.profiles WHERE id = ANY(${p}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.sub_cities WHERE city_id = ANY(${made.cities}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.cities WHERE id = ANY(${made.cities}::uuid[])`;
    });
  }, 60_000);

  it('the owners can reach their own objects (so a refusal below is about ownership, not a broken fixture)', async () => {
    expect((await call(seeker, 'GET', `/conversations/${ids.conversation}`)).status).toBe(200);
    expect((await call(seeker, 'GET', `/offers/${ids.offer}`)).status).toBe(200);
    expect((await call(seeker, 'GET', `/viewings/${ids.viewing}`)).status).toBe(200);
    expect((await call(seeker, 'GET', `/orders/${ids.order}`)).status).toBe(200);
    expect((await call(seeker, 'GET', `/invoices/${ids.invoice}/download?locale=en`)).status).toBe(200);
    expect((await call(lister, 'GET', `/me/listings/${ids.draft}`)).status).toBe(200);
    expect((await call(lister, 'GET', `/listings/${ids.draft}/media`)).status).toBe(200);
  });

  // dec-22 SEC-01: the nine v1 writes are retired. The routes stay for old builds and answer 410 to the OWNER, not only to a stranger.
  it('every retired v1 write answers 410 gone_upgrade_required to the owner and changes nothing', async () => {
    const before = await snapshot();
    const listingBody = {
      p_title: 'The owner renamed this listing', p_description: 'd'.repeat(60), p_price: 1, p_property_type: 'apartment', p_purpose: 'rent',
      p_sub_city_id: '00000000-0000-4000-8000-000000000001',
    };
    const retired: Array<[Method, string, object?]> = [
      ['POST', '/owner/listings', listingBody],
      ['PATCH', `/owner/listings/${ids.listing}`, listingBody],
      ['POST', `/owner/listings/${ids.draft}/submit`, {}],
      ['POST', `/owner/listings/${ids.listing}/renew`, {}],
      ['DELETE', `/owner/listings/${ids.draft}`],
      ['DELETE', `/owner/media/${ids.media}`],
      ['PUT', `/owner/media/${ids.media}/primary`, {}],
      ['PUT', `/owner/listings/${ids.draft}/media/order`, { p_ids: [ids.media] }],
      ['DELETE', `/owner/video/${ids.media}`],
    ];
    for (const [method, url, body] of retired) {
      const res = await call(lister, method, url, body);
      expect([res.status, res.body.error], `${method} ${url}`).toEqual([410, 'gone_upgrade_required']);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('a stranger is refused on every :id endpoint, gets no data, and changes nothing', async () => {
    const before = await snapshot();
    const leaks: string[] = [];
    for (const probe of PROBES) {
      const url = probe.url(ids);
      const res = await call(stranger, probe.method, url, probe.body?.(ids));
      const label = `${probe.name}: ${probe.method} ${url} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`;
      if (res.status === 422) {
        leaks.push(`${label} (the probe's input is invalid, so the sweep never reached the service)`);
        continue;
      }
      if (probe.noop) {
        if (res.status >= 500 || (res.status < 300 && res.body.data != null && probe.method === 'GET')) leaks.push(label);
        continue;
      }
      const refused = (res.status === 403 || res.status === 404 || res.status === 410) && res.body.data == null;
      const code = res.body.error ?? '';
      if (!refused || !/^(forbidden|not_found|[a-z_]+_not_found|gone_upgrade_required)$/.test(code)) leaks.push(label);
    }
    expect(leaks).toEqual([]);
    expect(await snapshot()).toEqual(before);
  }, 120_000);
});
