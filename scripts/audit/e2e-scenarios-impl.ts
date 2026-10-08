/**
 * The scenarios behind `e2e-scenarios.ts` (Phase 6.4). Loaded AFTER the harness has pointed
 * `DATABASE_URL` at the scratch clone, because `@Gezalink/database` builds its Prisma client
 * at import time.
 */

import type { Client } from 'pg';

import { callRpcAs } from '../../packages/api/src/rpc-core';
import { loadActor } from '../../packages/api/src/domain/actor';
import type { Actor } from '../../packages/api/src/domain/permissions';
import { linkCustomerToProfile } from '../../packages/api/src/domain/customers';
import { linkInquiry, logInboundInquiry } from '../../packages/api/src/domain/inquiries';
import { createRequirement, qualifyRequirement, startQualifying } from '../../packages/api/src/domain/requirements';
import { reassignRequirement } from '../../packages/api/src/domain/assignment';
import { logActivity } from '../../packages/api/src/domain/activities';
import { suggestListing, setShortlistStatus } from '../../packages/api/src/domain/shortlist';
import { confirmListingAvailable } from '../../packages/api/src/domain/listing-availability';
import {
  bookShowing, completeShowing, markNoShow, reassignShowingExecutor, startShowing, verifyShowingCode,
} from '../../packages/api/src/domain/showings';
import { respondOnBehalf, submitOnBehalf } from '../../packages/api/src/domain/offers';
import { fulfillRequirementForDeal } from '../../packages/api/src/domain/deals';
import { expireInquiries } from '../../packages/api/src/domain/inquiries';
import { profile, staff, listing as mkListing, id as hid } from '../../packages/api/src/__tests__/db-harness';

type Step = (
  scn: string, actor: string, via: string, expectText: string,
  fn: () => Promise<{ ok: boolean; got: unknown } | void>,
  state?: () => { sql: string; params?: unknown[] },
) => Promise<void>;

export interface Ctx {
  pg: Client;
  step: Step;
  refuses: (fn: () => Promise<unknown>, code: string | RegExp) => Promise<{ ok: boolean; got: string }>;
  eq: (got: unknown, want: unknown) => { ok: boolean; got: unknown };
  q1: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T>;
  qid: (sql: string, params?: unknown[]) => Promise<string>;
  /** The code the action layer would report for a thrown error. */
  codeOf: (e: unknown) => string;
  only?: string[];
}

// ===========================================================================
// World
// ===========================================================================

export interface World {
  city: string; sub: string; sub2: string;
  owner: string; ownerB: string;
  superAdmin: string; cityAdmin: string; finance: string; subAdmin: string; intake: string; intake2: string;
  advA: string; advB: string; advC: string;
  broker: string; batch: string;
}

let phoneSeq = 0;
/** A fresh Ethiopian mobile number (E.164). */
export const phone = () => `+25191${String(7000000 + ++phoneSeq * 7).padStart(7, '0')}`;

async function buildWorld(c: Ctx): Promise<World> {
  const { pg, qid } = c;
  const city = await qid(`INSERT INTO cities (name) VALUES ('E2E City ' || gen_random_uuid()) RETURNING id`);
  const sub = await qid(`INSERT INTO sub_cities (city_id, name) VALUES ($1, 'E2E Bole') RETURNING id`, [city]);
  const sub2 = await qid(`INSERT INTO sub_cities (city_id, name) VALUES ($1, 'E2E Yeka') RETURNING id`, [city]);

  const owner = await profile(pg, 'tenant', 'E2E Owner');
  const ownerB = await profile(pg, 'tenant', 'E2E Owner B');
  const superAdmin = await profile(pg, 'super_admin', 'E2E Super');
  const cityAdmin = await staff.cityAdmin(pg, city);
  const subAdmin = await staff.subcityAdmin(pg, sub);
  const advA = await staff.advisor(pg, sub, 'active', 'E2E Advisor A');
  const advB = await staff.advisor(pg, sub, 'active', 'E2E Advisor B');
  const advC = await staff.advisor(pg, sub, 'active', 'E2E Advisor C (cover)');
  const broker = await staff.broker(pg, sub, subAdmin, 'premium');

  const finance = await profile(pg, 'city_finance', 'E2E Finance');
  await pg.query(`INSERT INTO city_finance_profiles (id, assigned_city_id) VALUES ($1, $2)`, [finance, city]);
  const intake = await profile(pg, 'intake_agent', 'E2E Intake 1');
  const intake2 = await profile(pg, 'intake_agent', 'E2E Intake 2');
  for (const p of [intake, intake2]) {
    await pg.query(`INSERT INTO intake_city_assignments (profile_id, city_id) VALUES ($1, $2)`, [p, city]);
  }

  const batch = await qid(
    `INSERT INTO agreement_code_batches (city_id, prefix, quantity, issued_by_id) VALUES ($1, 'E2E', 200, $2) RETURNING id`,
    [city, superAdmin],
  );
  await pg.query(
    `INSERT INTO commission_rules (city_id, contract_type, listing_source, total_commission_pct, company_pct,
                                   city_pct, subcity_pct, broker_pct, effective_from, created_by_id)
     VALUES ($1, 'rental', 'owner_self_listed', 0.05, 0.4, 0.2, 0.2, 0.2, now() - interval '1 day', $2)`,
    [city, superAdmin],
  );
  return { city, sub, sub2, owner, ownerB, superAdmin, cityAdmin, finance, subAdmin, intake, intake2, advA, advB, advC, broker, batch };
}

/** A managed (high-value), public, active listing brokered by the premium broker. */
export async function managedListing(c: Ctx, w: World, title: string, opts: { price?: number; sub?: string; broker?: string | null; type?: string; purpose?: string } = {}) {
  const l = await mkListing(c.pg, opts.sub ?? w.sub, w.owner, {
    broker: opts.broker === undefined ? w.broker : opts.broker, price: opts.price ?? 25000, type: opts.type, purpose: opts.purpose,
  });
  await c.pg.query(
    `UPDATE listings SET title = $2, is_public = true, is_high_value = true, lat = 9.0100, lng = 38.7600 WHERE id = $1`,
    [l, title],
  );
  return l;
}

/** A signed-up consumer: profile + Better Auth user with a VERIFIED phone (what OTP sign-up leaves behind). */
export async function signUp(c: Ctx, name: string, ph: string, verified = true): Promise<string> {
  const p = await profile(c.pg, 'tenant', name);
  await c.pg.query(`UPDATE profiles SET phone_number = $2 WHERE id = $1`, [p, ph]);
  await c.pg.query(
    `INSERT INTO ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, true, $4, $5, now(), now())`,
    [p, name, `${p}@e2e.test`, ph, verified],
  );
  return p;
}

export const actorOf = async (id: string): Promise<Actor> => {
  const a = await loadActor(id);
  if (!a) throw new Error(`no actor ${id}`);
  return a;
};

/** A consumer / partner RPC as `who` (null = guest), the way apps/api calls it. */
export async function rpc<T = unknown>(who: string | null, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await callRpcAs<T>(who ? { id: who } : null, fn, args);
  if (res.error) {
    const e = new Error(res.error.message) as Error & { code?: string };
    e.code = res.error.message;
    throw e;
  }
  return res.data as T;
}
export const T = (value: unknown, cast: string) => ({ value, cast });

let dayCursor = 2;
/** A distinct future slot per call, so no two showings collide on (executor, start). */
export const nextSlot = () => {
  const d = new Date(Date.now() + ++dayCursor * 86_400_000).toISOString().slice(0, 10);
  return `${d}#1`;
};

let serialSeq = 0;
/** An allocated agreement code in `holder`'s custody. */
export async function allocatedCode(c: Ctx, w: World, holder: string): Promise<string> {
  const serial = `E2E-${Date.now().toString(36)}-${++serialSeq}`;
  await c.pg.query(
    `INSERT INTO agreement_codes (batch_id, serial_number, status, allocated_to_id, allocated_at)
     VALUES ($1, $2, 'allocated_to_actor', $3, now())`,
    [w.batch, serial, holder],
  );
  return serial;
}

export const wanted = (c: Ctx, k: string) => !c.only || c.only.includes(k);

// ===========================================================================
// Quiet fixtures: the same real calls the recorded steps make, without a row each.
// ===========================================================================

export const moveIn = (days = 30) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

export interface Customer { customerId: string; profileId: string; phone: string; requirementId: string; advisorId: string }

/** guest inquiry -> intake links it -> sign-up with a verified phone -> qualified into an advisor's hands. */
export async function activeCustomer(
  c: Ctx, w: World, listingId: string, name: string, opts: { advisorId?: string; signUp?: boolean } = {},
): Promise<Customer> {
  const ph = phone();
  const inq = await rpc<{ inquiry_id: string }>(null, 'create_inquiry', {
    p_listing_id: T(listingId, 'uuid'), p_device_id: T(`dev-${ph}`, 'text'), p_ip: T(null, 'text'),
  });
  const linked = await linkInquiry(inq.inquiry_id, { phone: ph, name }, {}, await actorOf(w.intake));
  let profileId = '';
  if (opts.signUp !== false) {
    profileId = await signUp(c, name, ph);
    await linkCustomerToProfile(profileId);
  }
  const q = await qualifyRequirement(
    linked.requirementId, { advisorId: opts.advisorId ?? null }, await actorOf(w.intake),
  );
  return { customerId: linked.customerId, profileId, phone: ph, requirementId: linked.requirementId, advisorId: q.advisorId };
}

/** Book (default executor = the cascade's default), start with GPS, key the OTP, complete as `outcome`. */
export async function runShowing(
  c: Ctx, w: World, req: string, listingId: string, executorId: string, booker: string, outcome: 'interested' | 'tenant_did_not_attend' = 'interested',
): Promise<string> {
  const booked = await bookShowing(req, listingId, executorId, nextSlot(), await actorOf(booker));
  const showingId = booked.showingId;
  const ex = await actorOf(executorId);
  if (outcome === 'tenant_did_not_attend') {
    await startShowing(showingId, 9.01, 38.76, ex);
    await markNoShow(showingId, 'customer did not arrive', ex);
    return showingId;
  }
  await startShowing(showingId, 9.01, 38.76, ex);
  const { verification_code } = await c.q1<{ verification_code: string }>(
    `SELECT verification_code FROM showing_requests WHERE id = $1`, [showingId],
  );
  await verifyShowingCode(showingId, verification_code, ex);
  await completeShowing(showingId, 'interested', 'walked through, likes it', ex);
  return showingId;
}

/** The customer offers; the property side (premium broker) accepts. Returns the accepted offer id. */
export async function acceptedOffer(c: Ctx, w: World, cust: Customer, listingId: string, amount = '25000'): Promise<string> {
  const offerId = await rpc<string>(cust.profileId, 'submit_offer', {
    p_listing_id: T(listingId, 'uuid'), p_amount: T(amount, 'numeric'), p_occupant_count: T(2, 'integer'),
    p_move_in_date: T(moveIn(), 'date'), p_lease_duration_months: T(12, 'integer'), p_occupant_type: T(null, 'text'),
    p_has_pets: T(false, 'boolean'), p_move_in_end: T(null, 'date'),
  });
  await rpc(w.broker, 'respond_offer', { p_offer_id: T(offerId, 'uuid'), p_action: T('accept', 'text'), p_counter_amount: T(null, 'numeric') });
  return offerId;
}

/** Capture to the photo (by `by`), the way the partner app does: draft, both signatures, photo + bound code. */
export async function captureAgreement(c: Ctx, w: World, offerId: string, by: string): Promise<{ agreementId: string; serial: string }> {
  const a = await rpc<{ id: string }>(by, 'save_agreement_draft', {
    p_client_draft_id: T(`draft-${offerId}`, 'text'),
    p_payload: T({
      offer_id: offerId, owner_name: 'E2E Owner', owner_phone: '+251911000002',
      tenant_name: 'E2E Tenant', tenant_phone: '+251911000001', agreed_amount: '25000',
    }, 'jsonb'),
  });
  await rpc(by, 'mark_agreement_tenant_signed', { p_agreement_id: T(a.id, 'uuid'), p_occurred_at: T(new Date().toISOString(), 'timestamptz') });
  await rpc(by, 'mark_agreement_owner_signed', { p_agreement_id: T(a.id, 'uuid'), p_occurred_at: T(new Date().toISOString(), 'timestamptz') });
  const serial = await allocatedCode(c, w, by);
  await rpc(by, 'register_agreement_photo', {
    p_agreement_id: T(a.id, 'uuid'), p_storage_path: T('agreements/e2e.jpg', 'text'), p_file_hash: T('hash', 'text'), p_code_serial: T(serial, 'text'),
  });
  return { agreementId: a.id, serial };
}

const CLOSE_PAYLOAD = (serial: string, price = '25000') => ({
  closing_price: price, contract_type: 'rental', buyer_name: 'E2E Tenant', buyer_phone: '+251911000001',
  seller_name: 'E2E Owner', seller_phone: '+251911000002', payment_channel: 'cash', payment_reference: `REF-${serial}`,
  agreement_code: serial,
});
export const closeDeal = (who: string, offerId: string, serial: string, price?: string) =>
  rpc<{ transaction_id: string }>(who, 'close_broker_deal_v2', { p_offer_id: T(offerId, 'uuid'), p_payload: T(CLOSE_PAYLOAD(serial, price), 'jsonb') });

/**
 * City Finance's `verifyDeal` -> `materializeVerifiedTransaction`, minus the Next session and
 * ledger materialization (`finance.ts` is `'use server'`; the finance suite covers the ledger).
 * The two writes this audit depends on are the same ones: the transaction and agreement reach
 * `verified`, and `fulfillRequirementForDeal` runs in that transaction.
 */
export async function emulateVerifyDeal(transactionId: string, financeId: string): Promise<void> {
  const { prisma } = await import('@Gezalink/database');
  await prisma.$transaction(async (tx) => {
    const now = new Date();
    const t = await tx.listingTransaction.update({
      where: { id: transactionId },
      data: { verification_status: 'verified', verified_by_id: financeId, verified_at: now, verified_via: 'agreement' },
      select: { agreement: { select: { id: true } } },
    });
    if (t.agreement) {
      await tx.agreement.update({ where: { id: t.agreement.id }, data: { status: 'verified', verified_at: now, verified_by_id: financeId } });
    }
    await fulfillRequirementForDeal(tx, transactionId, financeId);
  });
}

// ===========================================================================
// Scenario A — Contact Property, start to finish
// ===========================================================================

async function scenarioA(c: Ctx, w: World) {
  const S = 'A  Contact Property';
  const { step, pg, q1 } = c;
  const l = await managedListing(c, w, 'A — Bole 2BR');
  const ph = phone();
  const name = 'Almaz A.';
  let inquiryId = '', customerId = '', requirementId = '', profileId = '', advisorId = '', showingId = '', offerId = '';
  let executorId = '';

  await step(S, 'guest', 'rpc create_inquiry', 'inquiry created, unlinked (no customer, no requirement), expiring', async () => {
    const r = await rpc<{ inquiry_id: string }>(null, 'create_inquiry', {
      p_listing_id: T(l, 'uuid'), p_device_id: T('dev-A', 'text'), p_ip: T('10.0.0.1', 'text'),
    });
    inquiryId = r.inquiry_id;
    const row = await q1<{ customer_id: string | null; requirement_id: string | null; expires: boolean; outcome: string | null }>(
      `SELECT customer_id, requirement_id, expires_at IS NOT NULL AS expires, outcome::text FROM inquiries WHERE id = $1`, [inquiryId]);
    return c.eq({ c: row.customer_id, r: row.requirement_id, e: row.expires, o: row.outcome }, { c: null, r: null, e: true, o: null });
  });

  await step(S, 'intake agent', 'linkInquiry (domain)', 'one customer and one requirement (status new) created; inquiry linked', async () => {
    const r = await linkInquiry(inquiryId, { phone: ph, name }, {}, await actorOf(w.intake));
    customerId = r.customerId;
    requirementId = r.requirementId;
    const n = await q1<{ n: number; s: string }>(
      `SELECT (SELECT count(*) FROM customers c JOIN customer_contacts k ON k.customer_id = c.id WHERE k.kind = 'phone' AND k.value = $1)::int AS n,
              (SELECT status::text FROM property_requirements WHERE id = $2) AS s`, [ph, requirementId]);
    return c.eq(n, { n: 1, s: 'new' });
  });

  await step(S, 'customer', 'OTP sign-up, then linkCustomerToProfile', 'customer.profile_id = the new profile; the phone contact is verified', async () => {
    profileId = await signUp(c, name, ph, true);
    await linkCustomerToProfile(profileId);
    const row = await q1<{ linked: boolean; verified: boolean }>(
      `SELECT c.profile_id = $2 AS linked, k.verified_at IS NOT NULL AS verified
         FROM customers c JOIN customer_contacts k ON k.customer_id = c.id AND k.kind = 'phone' WHERE c.id = $1`, [customerId, profileId]);
    return c.eq(row, { linked: true, verified: true });
  });

  await step(S, 'intake agent', 'qualifyRequirement (resolver picks the advisor)', 'requirement active with exactly one current advisor', async () => {
    const q = await qualifyRequirement(requirementId, {}, await actorOf(w.intake));
    advisorId = q.advisorId;
    const row = await q1<{ status: string; adv: string }>(`SELECT status::text, current_advisor_id AS adv FROM property_requirements WHERE id = $1`, [requirementId]);
    return { ok: row.status === 'active' && row.adv === advisorId && [w.advA, w.advB, w.advC].includes(advisorId), got: row };
  });

  await step(S, 'advisor', 'logActivity (call, connected)', 'one call activity on the requirement', async () => {
    await logActivity({ type: 'call', direction: 'outbound', disposition: 'connected', body: 'Confirmed budget and move-in', requirementId }, await actorOf(advisorId));
    const n = await q1<{ n: number }>(`SELECT count(*)::int n FROM activities WHERE requirement_id = $1 AND type = 'call'`, [requirementId]);
    return c.eq(n, { n: 1 });
  });

  await step(S, 'advisor', 'confirmListingAvailable', 'listing.last_verified_at stamped', async () => {
    await confirmListingAvailable(l, await actorOf(advisorId), { requirementId });
    const row = await q1<{ v: boolean }>(`SELECT last_verified_at IS NOT NULL AS v FROM listings WHERE id = $1`, [l]);
    return c.eq(row, { v: true });
  });

  await step(S, 'advisor', 'bookShowing (executor = Premium Broker)', 'showing confirmed on the broker; requirement + current advisor untouched', async () => {
    executorId = w.broker;
    const b = await bookShowing(requirementId, l, executorId, nextSlot(), await actorOf(advisorId));
    showingId = b.showingId;
    const row = await q1<{ status: string; ex: string; adv: string; rs: string }>(
      `SELECT s.status::text, s.executor_id AS ex, r.current_advisor_id AS adv, r.status::text AS rs
         FROM showing_requests s JOIN property_requirements r ON r.id = s.requirement_id WHERE s.id = $1`, [showingId]);
    return { ok: row.status === 'confirmed' && row.ex === executorId && row.adv === advisorId && row.rs === 'active', got: row };
  });

  await step(S, 'Premium Broker (executor)', 'startShowing + verifyShowingCode + completeShowing(interested)', 'showing completed; executed_by = broker; shortlist interested; advisor unchanged', async () => {
    const ex = await actorOf(executorId);
    await startShowing(showingId, 9.01, 38.76, ex);
    const { verification_code } = await q1<{ verification_code: string }>(`SELECT verification_code FROM showing_requests WHERE id = $1`, [showingId]);
    await verifyShowingCode(showingId, verification_code, ex);
    await completeShowing(showingId, 'interested', 'likes it', ex);
    const row = await q1<{ status: string; by: string; adv: string; sl: string }>(
      `SELECT s.status::text, s.executed_by_id AS by, r.current_advisor_id AS adv,
              (SELECT rl.status::text FROM requirement_listings rl WHERE rl.requirement_id = r.id AND rl.listing_id = s.listing_id) AS sl
         FROM showing_requests s JOIN property_requirements r ON r.id = s.requirement_id WHERE s.id = $1`, [showingId]);
    return { ok: row.status === 'completed' && row.by === executorId && row.adv === advisorId && row.sl === 'interested', got: row };
  });

  await step(S, 'advisor', 'submitOnBehalf (recorded consent)', 'offer submitted for this customer + requirement + listing', async () => {
    const r = await submitOnBehalf({
      requirementId, listingId: l, amount: '24000.00', occupantCount: 2, moveInDate: moveIn(),
      verbalConsent: 'Customer agreed by phone at 14:05', leaseDurationMonths: 12,
    }, await actorOf(advisorId));
    offerId = r.offerId;
    const row = await q1<{ status: string; customer_id: string; requirement_id: string }>(`SELECT status::text, customer_id, requirement_id FROM offers WHERE id = $1`, [offerId]);
    return c.eq(row, { status: 'submitted', customer_id: customerId, requirement_id: requirementId });
  });

  await step(S, 'Premium Broker (property side)', 'rpc respond_offer(counter 26000)', 'offer countered', async () => {
    await rpc(w.broker, 'respond_offer', { p_offer_id: T(offerId, 'uuid'), p_action: T('counter', 'text'), p_counter_amount: T('26000', 'numeric') });
    const row = await q1<{ status: string }>(`SELECT status::text FROM offers WHERE id = $1`, [offerId]);
    return c.eq(row, { status: 'countered' });
  });

  await step(S, 'customer', 'rpc respond_offer(accept)', 'offer accepted', async () => {
    await rpc(profileId, 'respond_offer', { p_offer_id: T(offerId, 'uuid'), p_action: T('accept', 'text'), p_counter_amount: T(null, 'numeric') });
    const row = await q1<{ status: string }>(`SELECT status::text FROM offers WHERE id = $1`, [offerId]);
    return c.eq(row, { status: 'accepted' });
  });

  let agreementId = '', serial = '';
  await step(S, 'advisor (capturer)', 'save_agreement_draft, both signatures, register_agreement_photo', 'agreement keyed to the offer at photo_uploaded; code bound; listing reserved', async () => {
    const cap = await captureAgreement(c, w, offerId, advisorId);
    agreementId = cap.agreementId;
    serial = cap.serial;
    const row = await q1<{ a: string; offer: string; filled: string; code: string; listing: string }>(
      `SELECT a.status::text AS a, a.offer_id AS offer, a.filled_by_id AS filled,
              (SELECT status::text FROM agreement_codes WHERE serial_number = $2) AS code, l.status::text AS listing
         FROM agreements a JOIN listings l ON l.id = a.listing_id WHERE a.id = $1`, [agreementId, serial]);
    return { ok: row.a === 'photo_uploaded' && row.offer === offerId && row.filled === advisorId && row.code === 'bound_to_agreement' && row.listing === 'reserved', got: row };
  });

  let txnId = '';
  await step(S, 'Premium Broker (designated closer)', 'rpc close_broker_deal_v2', 'deal created against this offer; code consumed', async () => {
    const r = await closeDeal(w.broker, offerId, serial, '26000');
    txnId = r.transaction_id;
    const row = await q1<{ offer: string; code: string }>(
      `SELECT t.offer_id AS offer, (SELECT status::text FROM agreement_codes WHERE serial_number = $2) AS code FROM listing_transactions t WHERE t.id = $1`, [txnId, serial]);
    return c.eq(row, { offer: offerId, code: 'consumed_on_deal' });
  });

  await step(S, 'City Finance', 'verifyDeal (emulated: verify + fulfillRequirementForDeal)', 'requirement fulfilled by this deal; customer still active; one customer, one requirement; advisor unchanged', async () => {
    await emulateVerifyDeal(txnId, w.finance);
    const row = await q1<{ rs: string; deal: string; cs: string; adv: string; customers: number; reqs: number }>(
      `SELECT r.status::text AS rs, r.fulfilled_deal_id AS deal, c.status::text AS cs, r.current_advisor_id AS adv,
              (SELECT count(*)::int FROM customers c2 JOIN customer_contacts k ON k.customer_id = c2.id WHERE k.kind='phone' AND k.value=$2) AS customers,
              (SELECT count(*)::int FROM property_requirements r2 WHERE r2.customer_id = c.id) AS reqs
         FROM property_requirements r JOIN customers c ON c.id = r.customer_id WHERE r.id = $1`, [requirementId, ph]);
    return { ok: row.rs === 'fulfilled' && row.deal === txnId && row.cs === 'active' && row.adv === advisorId && row.customers === 1 && row.reqs === 1, got: row };
  });
  void pg;
}


export async function runAll(c: Ctx) {
  const w = await buildWorld(c);
  if (wanted(c, 'A')) await scenarioA(c, w);
  const more = await import('./e2e-scenarios-more');
  await more.runMore(c, w);
  void [createRequirement, startQualifying, reassignRequirement, suggestListing, setShortlistStatus, reassignShowingExecutor,
    respondOnBehalf, expireInquiries, logInboundInquiry, hid];
}
