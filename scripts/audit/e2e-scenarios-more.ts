/**
 * Scenarios B–H, AG and the edge cases (Phase 6.4). Same rules as `e2e-scenarios-impl.ts`:
 * real domain functions and real RPCs against the committed scratch clone.
 */

import { readFileSync } from 'node:fs';

import { linkCustomerToProfile, getCustomer360 } from '../../packages/api/src/domain/customers';
import { logInboundInquiry } from '../../packages/api/src/domain/inquiries';
import { createRequirement, qualifyRequirement, getRequirementDetail } from '../../packages/api/src/domain/requirements';
import { reassignRequirement, handleAdvisorAssignmentChange } from '../../packages/api/src/domain/assignment';
import { logActivity } from '../../packages/api/src/domain/activities';
import { scheduleFollowUp } from '../../packages/api/src/domain/follow-ups';
import { suggestListing, setShortlistStatus } from '../../packages/api/src/domain/shortlist';
import { reportListingUnavailable } from '../../packages/api/src/domain/listing-availability';
import { bookShowing, reassignShowingExecutor, startShowing, verifyShowingCode, completeShowing, markNoShow } from '../../packages/api/src/domain/showings';
import { respondOnBehalf, submitOnBehalf, getOfferDetail } from '../../packages/api/src/domain/offers';
import { getMyRequirements } from '../../packages/api/src/domain/advisor-queues';
import { runOfferSlaCron } from '../../packages/api/src/cron/offer-expiry';
import {
  T, acceptedOffer, activeCustomer, actorOf, allocatedCode, captureAgreement, closeDeal, emulateVerifyDeal,
  managedListing, moveIn, nextSlot, phone, rpc, runShowing, signUp, wanted, type Ctx, type World,
} from './e2e-scenarios-impl';

type Id = string;
const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id);
const submitOffer = (profileId: string, listingId: string, amount: string) =>
  rpc<string>(profileId, 'submit_offer', {
    p_listing_id: T(listingId, 'uuid'), p_amount: T(amount, 'numeric'), p_occupant_count: T(2, 'integer'),
    p_move_in_date: T(moveIn(), 'date'), p_lease_duration_months: T(12, 'integer'), p_occupant_type: T(null, 'text'),
    p_has_pets: T(false, 'boolean'), p_move_in_end: T(null, 'date'),
  });
const respond = (who: string, offerId: string, action: 'accept' | 'decline' | 'counter', counter: string | null = null) =>
  rpc(who, 'respond_offer', { p_offer_id: T(offerId, 'uuid'), p_action: T(action, 'text'), p_counter_amount: T(counter, 'numeric') });
const status = async (c: Ctx, table: string, id: Id) =>
  (await c.q1<{ s: string }>(`SELECT status::text AS s FROM ${table} WHERE id = $1`, [id])).s;

export async function runMore(c: Ctx, w: World) {
  if (wanted(c, 'B')) await scenarioB(c, w);
  if (wanted(c, 'C')) await scenarioC(c, w);
  if (wanted(c, 'D')) await scenarioD(c, w);
  if (wanted(c, 'E')) await scenarioE(c, w);
  if (wanted(c, 'F1')) await scenarioF1(c, w);
  if (wanted(c, 'F2')) await scenarioF2(c, w);
  if (wanted(c, 'F3')) await scenarioF3(c, w);
  if (wanted(c, 'AG')) await scenarioAG(c, w);
  if (wanted(c, 'G')) await scenarioG(c, w);
  if (wanted(c, 'H')) await scenarioH(c, w);
  if (wanted(c, 'EDGE')) await edgeCases(c, w);
}

// ===========================================================================
// B — Find Me
// ===========================================================================

async function scenarioB(c: Ctx, w: World) {
  const S = 'B  Find Me';
  const { step, q1 } = c;
  const [l1, l2, l3] = [
    await managedListing(c, w, 'B — Bole 2BR #1'), await managedListing(c, w, 'B — Bole 2BR #2'), await managedListing(c, w, 'B — Bole 3BR'),
  ];
  const ph = phone();
  let req = '', req2 = '', customerId = '', profileId = '', advisorId = '', offerId = '', showingId = '', txn = '', serial = '';
  const findMe = (device: string) =>
    rpc<{ requirement_id: string }>(null, 'create_find_me_request', {
      p_contact: T(ph, 'text'), p_name: T('Bekele B.', 'text'), p_purpose: T('rent', 'text'), p_property_types: T(['apartment'], 'text[]'),
      p_sub_city_id: T(w.sub, 'uuid'), p_budget_min: T(15000, 'numeric'), p_budget_max: T(30000, 'numeric'),
      p_bedrooms_min: T(2, 'integer'), p_device_id: T(device, 'text'),
    });

  await step(S, 'guest', 'rpc create_find_me_request', 'a customer for this phone and a requirement in status new', async () => {
    req = (await findMe('dev-B1')).requirement_id;
    const row = await q1<{ cid: string; s: string; n: number }>(
      `SELECT r.customer_id AS cid, r.status::text AS s,
              (SELECT count(*)::int FROM customer_contacts k WHERE k.kind='phone' AND k.value=$2) AS n
         FROM property_requirements r WHERE r.id = $1`, [req, ph]);
    customerId = row.cid;
    return { ok: row.s === 'new' && row.n === 1, got: row };
  });

  await step(S, 'guest', 'rpc create_find_me_request (second, same phone)', 'still ONE customer; a second brief is a new requirement by design (D5)', async () => {
    req2 = (await findMe('dev-B2')).requirement_id;
    const row = await q1<{ customers: number; reqs: number; same: boolean }>(
      `SELECT (SELECT count(DISTINCT customer_id)::int FROM customer_contacts WHERE kind='phone' AND value=$1) AS customers,
              (SELECT count(*)::int FROM property_requirements WHERE customer_id=$2) AS reqs,
              (SELECT customer_id FROM property_requirements WHERE id=$3) = $2 AS same`, [ph, customerId, req2]);
    return { ok: row.customers === 1 && row.reqs === 2 && row.same, got: row };
  });

  await step(S, 'intake agent', 'qualifyRequirement', 'first brief active with one advisor', async () => {
    const intake = await actorOf(w.intake);
    const q = await qualifyRequirement(req, {}, intake);
    advisorId = q.advisorId;
    const row = await q1<{ s: string; adv: string }>(`SELECT status::text s, current_advisor_id adv FROM property_requirements WHERE id=$1`, [req]);
    return { ok: row.s === 'active' && row.adv === advisorId, got: row };
  });

  await step(S, 'customer', 'OTP sign-up + linkCustomerToProfile', 'the guest customer is now the signed-in user (same customer id)', async () => {
    profileId = await signUp(c, 'Bekele B.', ph, true);
    await linkCustomerToProfile(profileId);
    const row = await q1<{ cid: string }>(`SELECT id AS cid FROM customers WHERE profile_id=$1`, [profileId]);
    return c.eq(row, { cid: customerId });
  });

  await step(S, 'advisor', 'suggestListing x3', 'three shortlist rows, all suggested', async () => {
    const adv = await actorOf(advisorId);
    for (const l of [l1, l2, l3]) await suggestListing(req, l, 'matches the brief', adv);
    const row = await q1<{ n: number; sug: number }>(
      `SELECT count(*)::int n, count(*) FILTER (WHERE status='suggested')::int sug FROM requirement_listings WHERE requirement_id=$1`, [req]);
    return c.eq(row, { n: 3, sug: 3 });
  });

  await step(S, 'advisor (records customer verdict)', 'setShortlistStatus(interested)', 'one interested, two still suggested; requirement status unchanged', async () => {
    const rl = await q1<{ id: string }>(`SELECT id FROM requirement_listings WHERE requirement_id=$1 AND listing_id=$2`, [req, l2]);
    await setShortlistStatus(rl.id, 'interested', null, await actorOf(advisorId));
    const row = await q1<{ i: number; s: number; rs: string }>(
      `SELECT count(*) FILTER (WHERE rl.status='interested')::int i, count(*) FILTER (WHERE rl.status='suggested')::int s, r.status::text rs
         FROM requirement_listings rl JOIN property_requirements r ON r.id=rl.requirement_id WHERE rl.requirement_id=$1 GROUP BY r.status`, [req]);
    return c.eq(row, { i: 1, s: 2, rs: 'active' });
  });

  await step(S, 'advisor (executor)', 'bookShowing + start + OTP + complete(interested)', 'showing completed by the advisor', async () => {
    showingId = await runShowing(c, w, req, l2, advisorId, advisorId);
    const row = await q1<{ s: string; by: string }>(`SELECT status::text s, executed_by_id by FROM showing_requests WHERE id=$1`, [showingId]);
    return c.eq(row, { s: 'completed', by: advisorId });
  });

  await step(S, 'customer', 'rpc submit_offer', 'offer submitted: customer + requirement + listing', async () => {
    offerId = await submitOffer(profileId, l2, '22000');
    const row = await q1<{ s: string; cu: string; r: string; l: string }>(`SELECT status::text s, customer_id cu, requirement_id r, listing_id l FROM offers WHERE id=$1`, [offerId]);
    return c.eq(row, { s: 'submitted', cu: customerId, r: req, l: l2 });
  });

  await step(S, 'Premium Broker', 'rpc respond_offer(counter)', 'countered at 24000', async () => {
    await respond(w.broker, offerId, 'counter', '24000');
    const row = await q1<{ s: string; a: string }>(`SELECT status::text s, current_amount::text a FROM offers WHERE id=$1`, [offerId]);
    return { ok: row.s === 'countered' && Number(row.a) === 24000, got: row };
  });

  await step(S, 'customer', 'rpc respond_offer(accept)', 'accepted', async () => {
    await respond(profileId, offerId, 'accept');
    return c.eq({ s: await status(c, 'offers', offerId) }, { s: 'accepted' });
  });

  await step(S, 'advisor + Premium Broker', 'agreement capture, close_broker_deal_v2', 'a deal keyed to the offer', async () => {
    const cap = await captureAgreement(c, w, offerId, advisorId);
    serial = cap.serial;
    txn = (await closeDeal(w.broker, offerId, serial, '24000')).transaction_id;
    const row = await q1<{ offer: string }>(`SELECT offer_id offer FROM listing_transactions WHERE id=$1`, [txn]);
    return c.eq(row, { offer: offerId });
  });

  await step(S, 'City Finance', 'verifyDeal (emulated)', 'first brief fulfilled; second brief untouched; still one customer', async () => {
    await emulateVerifyDeal(txn, w.finance);
    const row = await q1<{ a: string; b: string; cs: string }>(
      `SELECT (SELECT status::text FROM property_requirements WHERE id=$1) a, (SELECT status::text FROM property_requirements WHERE id=$2) b,
              (SELECT status::text FROM customers WHERE id=$3) cs`, [req, req2, customerId]);
    return c.eq(row, { a: 'fulfilled', b: 'new', cs: 'active' });
  });
}

// ===========================================================================
// C — existing customer contacts another listing
// ===========================================================================

async function scenarioC(c: Ctx, w: World) {
  const S = 'C  Existing customer, another listing';
  const { step, q1 } = c;
  const l1 = await managedListing(c, w, 'C — rent #1');
  const l2 = await managedListing(c, w, 'C — rent #2');
  const lSale = await managedListing(c, w, 'C — villa for sale', { purpose: 'sale', price: 9_000_000, type: 'house' });
  const cust = await activeCustomer(c, w, l1, 'Chaltu C.', { advisorId: w.advA });
  let sale = '';

  await step(S, 'customer (signed in)', 'rpc create_inquiry on a second RENT listing', 'attaches to the SAME requirement (D5): same customer, same requirement, shortlist gains the listing', async () => {
    const r = await rpc<{ requirement_id: string }>(cust.profileId, 'create_inquiry', { p_listing_id: T(l2, 'uuid'), p_device_id: T('dev-C1', 'text'), p_ip: T(null, 'text') });
    const row = await q1<{ same: boolean; customers: number; reqs: number; inShortlist: boolean; adv: string }>(
      `SELECT $1::uuid = $2::uuid AS same,
              (SELECT count(DISTINCT customer_id)::int FROM customer_contacts WHERE kind='phone' AND value=$4) AS customers,
              (SELECT count(*)::int FROM property_requirements WHERE customer_id=$3) AS reqs,
              EXISTS (SELECT 1 FROM requirement_listings WHERE requirement_id=$2 AND listing_id=$5) AS "inShortlist",
              (SELECT current_advisor_id FROM property_requirements WHERE id=$2) AS adv`,
      [r.requirement_id, cust.requirementId, cust.customerId, cust.phone, l2]);
    return { ok: row.same && row.customers === 1 && row.reqs === 1 && row.inShortlist && row.adv === w.advA, got: row };
  });

  await step(S, 'customer (signed in)', 'rpc create_inquiry on a SALE listing', 'purpose differs, so a NEW requirement for the same customer', async () => {
    const r = await rpc<{ requirement_id: string }>(cust.profileId, 'create_inquiry', { p_listing_id: T(lSale, 'uuid'), p_device_id: T('dev-C2', 'text'), p_ip: T(null, 'text') });
    sale = r.requirement_id;
    const row = await q1<{ differs: boolean; customers: number; reqs: number; purpose: string; st: string }>(
      `SELECT $1::uuid <> $2::uuid AS differs, (SELECT count(DISTINCT customer_id)::int FROM customer_contacts WHERE kind='phone' AND value=$4) AS customers,
              (SELECT count(*)::int FROM property_requirements WHERE customer_id=$3) AS reqs,
              (SELECT purpose::text FROM property_requirements WHERE id=$1) AS purpose, (SELECT status::text FROM property_requirements WHERE id=$1) AS st`,
      [sale, cust.requirementId, cust.customerId, cust.phone]);
    return { ok: row.differs && row.customers === 1 && row.reqs === 2 && row.purpose === 'sale', got: row };
  });

  await step(S, 'intake agent', 'qualifyRequirement (resolver)', 'advisor continuity: the new brief goes to the advisor who already owns this customer', async () => {
    const q = await qualifyRequirement(sale, {}, await actorOf(w.intake));
    return { ok: q.advisorId === w.advA, got: { advisor: q.advisorId, expected: w.advA } };
  });

  await step(S, 'guest (not signed in)', 'rpc create_inquiry, then intake links it to the existing customer', 'intake decides it is a different brief: createRequirement + linkInquiry(requirementId)', async () => {
    const inq = await rpc<{ inquiry_id: string }>(null, 'create_inquiry', { p_listing_id: T(l1, 'uuid'), p_device_id: T('dev-C3', 'text'), p_ip: T(null, 'text') });
    const intake = await actorOf(w.intake);
    const fresh = await createRequirement(cust.customerId, { purpose: 'rent', property_types: ['apartment'], sub_city_id: w.sub, budget_max: 40000, notes: 'second, separate brief' }, intake);
    const { linkInquiry } = await import('../../packages/api/src/domain/inquiries');
    const linked = await linkInquiry(inq.inquiry_id, { customerId: cust.customerId }, { requirementId: fresh.requirementId }, intake);
    const row = await q1<{ reqs: number; ok: boolean }>(
      `SELECT (SELECT count(*)::int FROM property_requirements WHERE customer_id=$1) reqs,
              (SELECT requirement_id FROM inquiries WHERE id=$2) = $3 AS ok`, [cust.customerId, inq.inquiry_id, linked.requirementId]);
    return { ok: row.reqs === 3 && row.ok, got: row };
  });
}

// ===========================================================================
// D — two requirements, two advisors
// ===========================================================================

async function scenarioD(c: Ctx, w: World) {
  const S = 'D  Two requirements, two advisors';
  const { step, q1 } = c;
  const lApt = await managedListing(c, w, 'D — apartment');
  const lOffice = await managedListing(c, w, 'D — office', { type: 'commercial', price: 60000 });
  const cust = await activeCustomer(c, w, lApt, 'Dawit D.', { advisorId: w.advA });
  const intake = await actorOf(w.intake);
  const actA = await actorOf(w.advA);
  const actB = await actorOf(w.advB);
  let r2 = '';

  await step(S, 'intake agent', 'createRequirement(commercial office) + qualifyRequirement(advisor B)', 'second brief with Advisor B; first stays with Advisor A', async () => {
    r2 = (await createRequirement(cust.customerId, { purpose: 'rent', property_types: ['commercial'], sub_city_id: w.sub, budget_max: 80000 }, intake)).requirementId;
    await qualifyRequirement(r2, { advisorId: w.advB }, intake);
    const row = await q1<{ a: string; b: string }>(
      `SELECT (SELECT current_advisor_id FROM property_requirements WHERE id=$1) a, (SELECT current_advisor_id FROM property_requirements WHERE id=$2) b`, [cust.requirementId, r2]);
    return c.eq(row, { a: w.advA, b: w.advB });
  });

  await step(S, 'advisor A / advisor B', 'getMyRequirements', 'each advisor sees only their own requirement', async () => {
    const mineA = ids(await getMyRequirements(actA)), mineB = ids(await getMyRequirements(actB));
    const ok = mineA.includes(cust.requirementId) && !mineA.includes(r2) && mineB.includes(r2) && !mineB.includes(cust.requirementId);
    return { ok, got: { A_sees_r1: mineA.includes(cust.requirementId), A_sees_r2: mineA.includes(r2), B_sees_r1: mineB.includes(cust.requirementId), B_sees_r2: mineB.includes(r2) } };
  });

  await step(S, 'advisor A', 'getRequirementDetail on the other advisor\'s requirement', 'forbidden', () => c.refuses(() => getRequirementDetail(r2, actA), 'FORBIDDEN'));

  await step(S, 'advisor A / advisor B', 'logActivity + scheduleFollowUp on their own requirement', 'activities and follow-ups land on the right requirement and assignee', async () => {
    await logActivity({ type: 'note', body: 'apartment notes', requirementId: cust.requirementId }, actA);
    await logActivity({ type: 'note', body: 'office notes', requirementId: r2 }, actB);
    const due = new Date(Date.now() + 86_400_000);
    await scheduleFollowUp({ requirementId: cust.requirementId, reason: 'customer_requested', dueAt: due }, actA);
    await scheduleFollowUp({ requirementId: r2, reason: 'customer_requested', dueAt: due }, actB);
    const row = await q1<{ a1: number; a2: number; f1: string; f2: string }>(
      `SELECT (SELECT count(*)::int FROM activities WHERE requirement_id=$1) a1, (SELECT count(*)::int FROM activities WHERE requirement_id=$2) a2,
              (SELECT assigned_to_id FROM follow_ups WHERE requirement_id=$1) f1, (SELECT assigned_to_id FROM follow_ups WHERE requirement_id=$2) f2`, [cust.requirementId, r2]);
    return c.eq(row, { a1: 1, a2: 1, f1: w.advA, f2: w.advB });
  });

  await step(S, 'advisor A', 'logActivity on advisor B\'s requirement', 'forbidden', () => c.refuses(() => logActivity({ type: 'note', body: 'intruder', requirementId: r2 }, actA), 'FORBIDDEN'));

  await step(S, 'advisor A / advisor B', 'submitOnBehalf on each requirement', 'two offers, each on its own requirement, same customer', async () => {
    const oA = await submitOnBehalf({ requirementId: cust.requirementId, listingId: lApt, amount: '24000.00', occupantCount: 2, moveInDate: moveIn(), verbalConsent: 'agreed on call' }, actA);
    const oB = await submitOnBehalf({ requirementId: r2, listingId: lOffice, amount: '58000.00', occupantCount: 4, moveInDate: moveIn(), verbalConsent: 'agreed on call' }, actB);
    const row = await q1<{ n: number; sameCustomer: boolean; distinct: boolean }>(
      `SELECT count(*)::int n, count(DISTINCT customer_id) = 1 AS "sameCustomer", count(DISTINCT requirement_id) = 2 AS distinct FROM offers WHERE id IN ($1,$2)`, [oA.offerId, oB.offerId]);
    return { ok: row.n === 2 && row.sameCustomer && row.distinct, got: row };
  });

  await step(S, 'intake agent', 'getCustomer360', 'the 360 shows both requirements', async () => {
    const x = await getCustomer360(cust.customerId, intake);
    const got = ids(x.requirements as unknown as Array<{ id: string }>);
    return { ok: got.includes(cust.requirementId) && got.includes(r2), got: { requirements: got.length, scope_limited: x.scope_limited } };
  });

  await step(S, 'advisor A', 'getCustomer360', 'customer-level read for an advisor who owns one of the requirements (matrix: "customers with a requirement they currently own"): unclipped', async () => {
    const x = await getCustomer360(cust.customerId, actA);
    const got = ids(x.requirements as unknown as Array<{ id: string }>);
    const seesBNote = JSON.stringify(x.activities).includes('office notes');
    return {
      ok: got.includes(cust.requirementId) && got.includes(r2) && x.scope_limited === false,
      got: { sees_own: got.includes(cust.requirementId), sees_other_advisors_requirement: got.includes(r2), sees_other_advisors_activity_body: seesBNote, scope_limited: x.scope_limited },
    };
  });

}

// ===========================================================================
// E — reassignment A -> B
// ===========================================================================

async function scenarioE(c: Ctx, w: World) {
  const S = 'E  Reassignment A to B';
  const { step, q1 } = c;
  const l1 = await managedListing(c, w, 'E — listing #1');
  const l2 = await managedListing(c, w, 'E — listing #2');
  const cust = await activeCustomer(c, w, l1, 'Eden E.', { advisorId: w.advA });
  const actA = await actorOf(w.advA), actB = await actorOf(w.advB), admin = await actorOf(w.cityAdmin);
  let offer1 = '', offer2 = '', t0 = new Date();

  await step(S, 'customer + advisor A', 'submit_offer, scheduleFollowUp (before the move)', 'an open offer and a follow-up, both belonging to A\'s case', async () => {
    offer1 = await submitOffer(cust.profileId, l1, '23000');
    await scheduleFollowUp({ requirementId: cust.requirementId, reason: 'customer_requested', dueAt: new Date(Date.now() + 3_600_000) }, actA);
    const row = await q1<{ adv: string; fu: string }>(
      `SELECT r.current_advisor_id adv, (SELECT assigned_to_id FROM follow_ups WHERE requirement_id=r.id) fu FROM property_requirements r WHERE r.id=$1`, [cust.requirementId]);
    return c.eq(row, { adv: w.advA, fu: w.advA });
  });

  await step(S, 'City Admin', 'reassignRequirement(A to B, with note)', 'current advisor = B; an event row A to B with the note and the actor', async () => {
    t0 = new Date();
    await reassignRequirement(cust.requirementId, w.advB, 'A on leave', admin, { expectedCurrent: w.advA });
    const row = await q1<{ adv: string; from: string; to: string; note: string; actor: string }>(
      `SELECT r.current_advisor_id adv, e.from_advisor_id "from", e.to_advisor_id "to", e.note, e.actor_id actor
         FROM property_requirements r JOIN requirement_advisor_events e ON e.requirement_id=r.id WHERE r.id=$1 ORDER BY e.created_at DESC LIMIT 1`, [cust.requirementId]);
    return c.eq(row, { adv: w.advB, from: w.advA, to: w.advB, note: 'A on leave', actor: w.cityAdmin });
  });

  await step(S, 'system', 'follow-ups move with the case', 'the open follow-up is now B\'s', async () => {
    const row = await q1<{ fu: string }>(`SELECT assigned_to_id fu FROM follow_ups WHERE requirement_id=$1`, [cust.requirementId]);
    return c.eq(row, { fu: w.advB });
  });

  await step(S, 'advisor A', 'logActivity / getRequirementDetail / getMyRequirements', 'A loses access to the requirement', async () => {
    const w1 = await c.refuses(() => logActivity({ type: 'note', body: 'still mine?', requirementId: cust.requirementId }, actA), 'FORBIDDEN');
    const w2 = await c.refuses(() => getRequirementDetail(cust.requirementId, actA), 'FORBIDDEN');
    const mine = ids(await getMyRequirements(actA));
    return { ok: w1.ok && w2.ok && !mine.includes(cust.requirementId), got: { log: w1.got, detail: w2.got, still_listed: mine.includes(cust.requirementId) } };
  });

  await step(S, 'advisor B', 'getMyRequirements / logActivity / getOfferDetail(existing offer)', 'B gains the requirement and sees the existing offer', async () => {
    const mine = ids(await getMyRequirements(actB));
    await logActivity({ type: 'note', body: 'took over', requirementId: cust.requirementId }, actB);
    const detail = await getOfferDetail(offer1, actB);
    return { ok: mine.includes(cust.requirementId) && Boolean(detail), got: { listed: mine.includes(cust.requirementId), offer_visible: Boolean(detail) } };
  });

  await step(S, 'advisor A', 'getOfferDetail(existing offer)', 'A can no longer read it', () => c.refuses(() => getOfferDetail(offer1, actA), 'FORBIDDEN'));

  await step(S, 'customer', 'submit_offer (after the move)', 'the notification for the new offer goes to B and not to A', async () => {
    offer2 = await submitOffer(cust.profileId, l2, '25000');
    const row = await q1<{ b: number; a: number }>(
      `SELECT count(*) FILTER (WHERE recipient_id=$2)::int b, count(*) FILTER (WHERE recipient_id=$3)::int a
         FROM in_app_notifications WHERE created_at >= $1 AND payload::text ILIKE '%' || $4 || '%'`, [t0, w.advB, w.advA, offer2]);
    return { ok: row.b >= 1 && row.a === 0, got: row };
  });
}

// ===========================================================================
// F1–F3 — showing execution and delegation (D6)
// ===========================================================================

async function scenarioF1(c: Ctx, w: World) {
  const S = 'F1 Advisor executes';
  const { step, q1 } = c;
  const l = await managedListing(c, w, 'F1 — listing');
  const cust = await activeCustomer(c, w, l, 'Fana F.', { advisorId: w.advA });
  const adv = await actorOf(w.advA);
  let showingId = '';

  await step(S, 'advisor', 'getExecutorCandidates / bookShowing("I\'ll attend")', 'booked on the advisor\'s own calendar; slot belongs to the advisor', async () => {
    showingId = (await bookShowing(cust.requirementId, l, w.advA, nextSlot(), adv)).showingId;
    const row = await q1<{ ex: string; owner: string; s: string }>(
      `SELECT s.executor_id ex, cs.owner_id owner, s.status::text s FROM showing_requests s LEFT JOIN calendar_slots cs ON cs.showing_request_id = s.id WHERE s.id=$1`, [showingId]);
    return c.eq(row, { ex: w.advA, owner: w.advA, s: 'confirmed' });
  });

  await step(S, 'advisor', 'startShowing (GPS) + verifyShowingCode (OTP)', 'started with GPS evidence; OTP verified', async () => {
    await startShowing(showingId, 9.01, 38.76, adv);
    const { verification_code } = await q1<{ verification_code: string }>(`SELECT verification_code FROM showing_requests WHERE id=$1`, [showingId]);
    await verifyShowingCode(showingId, verification_code, adv);
    const row = await q1<{ s: string; gps: boolean; v: boolean }>(`SELECT status::text s, start_lat IS NOT NULL gps, code_verified_at IS NOT NULL v FROM showing_requests WHERE id=$1`, [showingId]);
    return c.eq(row, { s: 'in_progress', gps: true, v: true });
  });

  await step(S, 'advisor', 'completeShowing(interested)', 'executed_by = advisor; current advisor and requirement status unchanged; shortlist interested', async () => {
    await completeShowing(showingId, 'interested', 'good fit', adv);
    const row = await q1<{ s: string; by: string; adv: string; rs: string; sl: string }>(
      `SELECT s.status::text s, s.executed_by_id by, r.current_advisor_id adv, r.status::text rs,
              (SELECT status::text FROM requirement_listings WHERE requirement_id=r.id AND listing_id=s.listing_id) sl
         FROM showing_requests s JOIN property_requirements r ON r.id=s.requirement_id WHERE s.id=$1`, [showingId]);
    return c.eq(row, { s: 'completed', by: w.advA, adv: w.advA, rs: 'active', sl: 'interested' });
  });
}

async function scenarioF2(c: Ctx, w: World) {
  const S = 'F2 Delegated execution';
  const { step, q1 } = c;
  const l = await managedListing(c, w, 'F2 — listing');
  const cust = await activeCustomer(c, w, l, 'Genet G.', { advisorId: w.advA });
  const adv = await actorOf(w.advA);
  let s1 = '', s2 = '';
  const t0 = new Date();

  await step(S, 'advisor', 'bookShowing(executor = SubCity Admin) [portal path]', 'executor is the SubCity Admin; advisor still owns the requirement', async () => {
    s1 = (await bookShowing(cust.requirementId, l, w.subAdmin, nextSlot(), adv)).showingId;
    const row = await q1<{ ex: string; adv: string }>(`SELECT s.executor_id ex, r.current_advisor_id adv FROM showing_requests s JOIN property_requirements r ON r.id=s.requirement_id WHERE s.id=$1`, [s1]);
    return c.eq(row, { ex: w.subAdmin, adv: w.advA });
  });

  await step(S, 'SubCity Admin (executor)', 'start + OTP + complete(interested)', 'executed_by = SubCity Admin; no ownership change', async () => {
    const ex = await actorOf(w.subAdmin);
    await startShowing(s1, 9.01, 38.76, ex);
    const { verification_code } = await q1<{ verification_code: string }>(`SELECT verification_code FROM showing_requests WHERE id=$1`, [s1]);
    await verifyShowingCode(s1, verification_code, ex);
    await completeShowing(s1, 'interested', 'fine', ex);
    const row = await q1<{ by: string; adv: string }>(`SELECT s.executed_by_id by, r.current_advisor_id adv FROM showing_requests s JOIN property_requirements r ON r.id=s.requirement_id WHERE s.id=$1`, [s1]);
    return c.eq(row, { by: w.subAdmin, adv: w.advA });
  });

  await step(S, 'advisor', 'bookShowing(executor = Premium Broker) [partner-app path]', 'executor is the broker', async () => {
    s2 = (await bookShowing(cust.requirementId, l, w.broker, nextSlot(), adv)).showingId;
    return c.eq(await q1(`SELECT executor_id ex FROM showing_requests WHERE id=$1`, [s2]), { ex: w.broker });
  });

  await step(S, 'Premium Broker (executor)', 'start, then no-show with a reason', 'executed_by = broker; showing no_show; requirement still active; advisor unchanged', async () => {
    const ex = await actorOf(w.broker);
    await startShowing(s2, 9.01, 38.76, ex);
    await markNoShow(s2, 'customer did not come', ex);
    const row = await q1<{ s: string; by: string; rs: string; adv: string }>(
      `SELECT s.status::text s, s.executed_by_id by, r.status::text rs, r.current_advisor_id adv FROM showing_requests s JOIN property_requirements r ON r.id=s.requirement_id WHERE s.id=$1`, [s2]);
    return c.eq(row, { s: 'no_show', by: w.broker, rs: 'active', adv: w.advA });
  });

  await step(S, 'system', 'in_app_notifications to the advisor', 'the advisor was notified of both outcomes', async () => {
    const row = await q1<{ n1: number; n2: number }>(
      `SELECT count(*) FILTER (WHERE payload::text ILIKE '%' || $3 || '%')::int n1, count(*) FILTER (WHERE payload::text ILIKE '%' || $4 || '%')::int n2
         FROM in_app_notifications WHERE recipient_id=$1 AND created_at >= $2`, [w.advA, t0, s1, s2]);
    return { ok: row.n1 >= 1 && row.n2 >= 1, got: row };
  });
}

async function scenarioF3(c: Ctx, w: World) {
  const S = 'F3 Executor change';
  const { step, q1 } = c;
  const l = await managedListing(c, w, 'F3 — listing');
  const cust = await activeCustomer(c, w, l, 'Hana H.', { advisorId: w.advA });
  const adv = await actorOf(w.advA);
  let showingId = '';

  await step(S, 'advisor', 'bookShowing(self)', 'booked on advisor A', async () => {
    showingId = (await bookShowing(cust.requirementId, l, w.advA, nextSlot(), adv)).showingId;
    return c.eq(await q1(`SELECT executor_id ex FROM showing_requests WHERE id=$1`, [showingId]), { ex: w.advA });
  });

  await step(S, 'advisor', 'reassignShowingExecutor(cover advisor) before start', 'slot moved to the cover advisor; showing_executor_changed audit row; requirement untouched', async () => {
    await reassignShowingExecutor(showingId, w.advC, null, adv);
    const row = await q1<{ ex: string; slot: string; audit: number; adv: string; rs: string }>(
      `SELECT s.executor_id ex, cs.owner_id slot,
              (SELECT count(*)::int FROM audit_logs a WHERE a.action = 'showing_executor_changed' AND a.entity_id = s.id) audit,
              r.current_advisor_id adv, r.status::text rs
         FROM showing_requests s JOIN property_requirements r ON r.id=s.requirement_id LEFT JOIN calendar_slots cs ON cs.showing_request_id=s.id WHERE s.id=$1`, [showingId]);
    return c.eq(row, { ex: w.advC, slot: w.advC, audit: 1, adv: w.advA, rs: 'active' });
  });

  await step(S, 'cover advisor', 'startShowing', 'in progress', async () => {
    await startShowing(showingId, 9.01, 38.76, await actorOf(w.advC));
    return c.eq(await q1(`SELECT status::text s FROM showing_requests WHERE id=$1`, [showingId]), { s: 'in_progress' });
  });

  await step(S, 'advisor', 'reassignShowingExecutor after start', 'executor_frozen; nothing moved; requirement untouched', async () => {
    const r = await c.refuses(() => reassignShowingExecutor(showingId, w.advB, null, adv), 'executor_frozen');
    const row = await q1<{ ex: string; adv: string }>(`SELECT s.executor_id ex, r.current_advisor_id adv FROM showing_requests s JOIN property_requirements r ON r.id=s.requirement_id WHERE s.id=$1`, [showingId]);
    return { ok: r.ok && row.ex === w.advC && row.adv === w.advA, got: { error: r.got, ...row } };
  });
}

// ===========================================================================
// AG — agreement captured by the advisor-executor, closed by the Premium Broker (D10)
// ===========================================================================

async function scenarioAG(c: Ctx, w: World) {
  const S = 'AG Agreement authority (D10)';
  const { step, q1 } = c;
  const l = await managedListing(c, w, 'AG — listing');
  const cust = await activeCustomer(c, w, l, 'Iyob I.', { advisorId: w.advA });
  let offerId = '', agreementId = '', serial = '', txn = '';

  await step(S, 'advisor (executor)', 'F1 showing ends interested', 'completed, executed_by = advisor', async () => {
    const sid = await runShowing(c, w, cust.requirementId, l, w.advA, w.advA);
    return c.eq(await q1(`SELECT status::text s, executed_by_id by FROM showing_requests WHERE id=$1`, [sid]), { s: 'completed', by: w.advA });
  });

  await step(S, 'customer + Premium Broker', 'submit_offer, respond_offer(accept)', 'offer accepted', async () => {
    offerId = await acceptedOffer(c, w, cust, l, '25000');
    return c.eq({ s: await status(c, 'offers', offerId) }, { s: 'accepted' });
  });

  await step(S, 'advisor (capturer)', 'save_agreement_draft + mark_agreement_tenant_signed', 'filled_by = advisor; listing RESERVED at the tenant signature', async () => {
    const a = await rpc<{ id: string }>(w.advA, 'save_agreement_draft', {
      p_client_draft_id: T(`ag-${offerId}`, 'text'),
      p_payload: T({ offer_id: offerId, owner_name: 'E2E Owner', owner_phone: '+251911000002', tenant_name: 'Iyob I.', tenant_phone: cust.phone, agreed_amount: '25000' }, 'jsonb'),
    });
    agreementId = a.id;
    await rpc(w.advA, 'mark_agreement_tenant_signed', { p_agreement_id: T(agreementId, 'uuid'), p_occurred_at: T(new Date().toISOString(), 'timestamptz') });
    const row = await q1<{ fb: string; a: string; l: string }>(
      `SELECT a.filled_by_id fb, a.status::text a, l.status::text l FROM agreements a JOIN listings l ON l.id=a.listing_id WHERE a.id=$1`, [agreementId]);
    return c.eq(row, { fb: w.advA, a: 'tenant_signed', l: 'reserved' });
  });

  await step(S, 'Premium Broker (designated closer)', 'mark_agreement_owner_signed', 'owner signature recorded by the closer on the advisor\'s agreement', async () => {
    await rpc(w.broker, 'mark_agreement_owner_signed', { p_agreement_id: T(agreementId, 'uuid'), p_occurred_at: T(new Date().toISOString(), 'timestamptz') });
    return c.eq(await q1(`SELECT status::text s, filled_by_id fb FROM agreements WHERE id=$1`, [agreementId]), { s: 'owner_signed', fb: w.advA });
  });

  await step(S, 'advisor', 'register_agreement_photo with a code allocated to the advisor', 'code BOUND to the agreement; agreement photo_uploaded', async () => {
    serial = await allocatedCode(c, w, w.advA);
    await rpc(w.advA, 'register_agreement_photo', { p_agreement_id: T(agreementId, 'uuid'), p_storage_path: T('agreements/ag.jpg', 'text'), p_file_hash: T('h', 'text'), p_code_serial: T(serial, 'text') });
    const row = await q1<{ a: string; code: string; by: string }>(
      `SELECT a.status::text a, k.status::text code, k.bound_by_id by FROM agreements a JOIN agreement_codes k ON k.serial_number=$2 WHERE a.id=$1`, [agreementId, serial]);
    return c.eq(row, { a: 'photo_uploaded', code: 'bound_to_agreement', by: w.advA });
  });

  await step(S, 'advisor', 'rpc close_broker_deal_v2', 'forbidden: the advisor never closes', () => c.refuses(() => closeDeal(w.advA, offerId, serial), 'forbidden'));

  await step(S, 'Premium Broker (designated closer)', 'rpc close_broker_deal_v2 with the same serial', 'deal closed; code consumed_on_deal; deal executed_by = broker; tenant confirmation pending', async () => {
    txn = (await closeDeal(w.broker, offerId, serial)).transaction_id;
    const row = await q1<{ code: string; by: string; tcs: string; fb: string; adv: string }>(
      `SELECT k.status::text code, t.executed_by_id by, t.tenant_confirmation_status::text tcs, a.filled_by_id fb, r.current_advisor_id adv
         FROM listing_transactions t JOIN agreements a ON a.transaction_id=t.id JOIN agreement_codes k ON k.serial_number=$2
         JOIN offers o ON o.id=t.offer_id JOIN property_requirements r ON r.id=o.requirement_id WHERE t.id=$1`, [txn, serial]);
    return c.eq(row, { code: 'consumed_on_deal', by: w.broker, tcs: 'pending', fb: w.advA, adv: w.advA });
  });

  await step(S, 'City Finance', 'verifyDeal (emulated)', 'agreement verified; requirement fulfilled', async () => {
    await emulateVerifyDeal(txn, w.finance);
    return c.eq(await q1(`SELECT a.status::text a, r.status::text r FROM agreements a JOIN offers o ON o.id=a.offer_id JOIN property_requirements r ON r.id=o.requirement_id WHERE a.id=$1`, [agreementId]), { a: 'verified', r: 'fulfilled' });
  });
}

// ===========================================================================
// G — negotiation, two-tier reserve, ghost path
// ===========================================================================

async function scenarioG(c: Ctx, w: World) {
  const S = 'G  Negotiation, two-tier reserve, ghost';
  const { step, q1 } = c;
  const l = await managedListing(c, w, 'G — single unit');
  const c1 = await activeCustomer(c, w, l, 'Girma G1', { advisorId: w.advA });
  const c2 = await activeCustomer(c, w, l, 'Girma G2', { advisorId: w.advB });
  const actA = await actorOf(w.advA), intake = await actorOf(w.intake);
  let o1 = '', o2 = '';

  await step(S, 'customer 1', 'submit_offer', 'submitted', async () => {
    o1 = await submitOffer(c1.profileId, l, '23000');
    return c.eq({ s: await status(c, 'offers', o1) }, { s: 'submitted' });
  });
  await step(S, 'Premium Broker', 'respond_offer(counter 27000)', 'countered', async () => {
    await respond(w.broker, o1, 'counter', '27000');
    return c.eq({ s: await status(c, 'offers', o1) }, { s: 'countered' });
  });
  await step(S, 'advisor 1 (on behalf of the customer)', 'respondOnBehalf(tenant, counter 25000)', 'countered back, a call record with consent', async () => {
    const r = await respondOnBehalf({ offerId: o1, onBehalfOf: 'tenant', action: 'counter', counterAmount: '25000.00', callOutcome: 'reached_continuing', verbalConsent: 'customer agreed on the call' }, actA);
    const row = await q1<{ s: string; calls: number }>(`SELECT status::text s, (SELECT count(*)::int FROM on_behalf_actions WHERE offer_id=$1) calls FROM offers WHERE id=$1`, [o1]);
    return { ok: row.s === 'submitted' && row.calls >= 1 && Boolean(r), got: row };
  });
  await step(S, 'advisor 1', 'respondOnBehalf(owner = property side)', 'advisor_cannot_act_for_property_side (D4)', () =>
    c.refuses(() => respondOnBehalf({ offerId: o1, onBehalfOf: 'owner', action: 'accept', callOutcome: 'reached_continuing', verbalConsent: 'x' }, actA), 'advisor_cannot_act_for_property_side'));
  await step(S, 'Premium Broker', 'respond_offer(accept)', 'accepted (Tier 1)', async () => {
    await respond(w.broker, o1, 'accept');
    return c.eq({ s: await status(c, 'offers', o1) }, { s: 'accepted' });
  });
  await step(S, 'customer 2 + Premium Broker', 'rival offer on the same single-unit listing, accepted', 'a second accepted offer on the same listing (Tier 1 allows rivals)', async () => {
    o2 = await submitOffer(c2.profileId, l, '25000');
    await respond(w.broker, o2, 'accept');
    const row = await q1<{ n: number }>(`SELECT count(*)::int n FROM offers WHERE listing_id=$1 AND status='accepted'`, [l]);
    return c.eq(row, { n: 2 });
  });
  await step(S, 'advisor 1', 'first tenant signature on offer 1', 'listing reserved; the rival offer is backup-queued (Tier 2)', async () => {
    const a = await rpc<{ id: string }>(w.advA, 'save_agreement_draft', {
      p_client_draft_id: T(`g-${o1}`, 'text'),
      p_payload: T({ offer_id: o1, owner_name: 'E2E Owner', owner_phone: '+251911000002', tenant_name: 'G1', tenant_phone: c1.phone, agreed_amount: '25000' }, 'jsonb'),
    });
    await rpc(w.advA, 'mark_agreement_tenant_signed', { p_agreement_id: T(a.id, 'uuid'), p_occurred_at: T(new Date().toISOString(), 'timestamptz') });
    const row = await q1<{ l: string; q: boolean }>(
      `SELECT (SELECT status::text FROM listings WHERE id=$1) l, (SELECT backup_queued_at IS NOT NULL FROM offers WHERE id=$2) q`, [l, o2]);
    return c.eq(row, { l: 'reserved', q: true });
  });

  // ---- ghost path -------------------------------------------------------
  const lGhost = await managedListing(c, w, 'G — ghost listing');
  const c3 = await activeCustomer(c, w, lGhost, 'Girma G3', { advisorId: w.advA });
  let og = '';
  await step(S, 'customer 3', 'submit_offer; property side silent for 49h (simulated by back-dating updated_at)', 'submitted, then aged', async () => {
    og = await submitOffer(c3.profileId, lGhost, '24000');
    await c.pg.query(`UPDATE offers SET updated_at = now() - interval '49 hours', created_at = now() - interval '49 hours' WHERE id = $1`, [og]);
    return c.eq({ s: await status(c, 'offers', og) }, { s: 'submitted' });
  });
  await step(S, 'scheduler', 'runOfferSlaCron()', 'ghost flag stamped (status unchanged)', async () => {
    const r = await runOfferSlaCron();
    const row = await q1<{ g: boolean; s: string }>(`SELECT ghost_at IS NOT NULL g, status::text s FROM offers WHERE id=$1`, [og]);
    return { ok: row.g && row.s === 'submitted', got: { ...row, cron: r } };
  });
  await step(S, 'intake agent', 'respondOnBehalf(owner, decline, reached_declined)', 'offer rejected on the property side\'s behalf; call recorded', async () => {
    await respondOnBehalf({ offerId: og, onBehalfOf: 'owner', action: 'decline', callOutcome: 'reached_declined', verbalConsent: 'owner declined by phone' }, intake);
    const row = await q1<{ s: string; calls: number }>(`SELECT status::text s, (SELECT count(*)::int FROM on_behalf_actions WHERE offer_id=$1) calls FROM offers WHERE id=$1`, [og]);
    return { ok: row.s === 'declined' || row.s === 'rejected', got: row };
  });
}

// ===========================================================================
// H — fulfilled, then the customer returns
// ===========================================================================

async function scenarioH(c: Ctx, w: World) {
  const S = 'H  Return after fulfilment';
  const { step, q1 } = c;
  const l = await managedListing(c, w, 'H — first listing');
  const l2 = await managedListing(c, w, 'H — second listing');
  const cust = await activeCustomer(c, w, l, 'Hirut H.', { advisorId: w.advA });
  let txn = '';

  await step(S, 'whole flow (showing, offer, agreement, close, verify (emulated))', 'real domain + RPCs', 'requirement fulfilled by a verified deal', async () => {
    await runShowing(c, w, cust.requirementId, l, w.advA, w.advA);
    const offer = await acceptedOffer(c, w, cust, l, '25000');
    const { serial } = await captureAgreement(c, w, offer, w.advA);
    txn = (await closeDeal(w.broker, offer, serial)).transaction_id;
    await emulateVerifyDeal(txn, w.finance);
    return c.eq(await q1(`SELECT status::text s, fulfilled_deal_id d FROM property_requirements WHERE id=$1`, [cust.requirementId]), { s: 'fulfilled', d: txn });
  });

  await step(S, '(simulated) four months pass', 'back-date the requirement and deal by 120 days', 'only the clock moved', async () => {
    await c.pg.query(`ALTER TABLE property_requirements DISABLE TRIGGER USER`);
    await c.pg.query(`UPDATE property_requirements SET updated_at = now() - interval '120 days', last_activity_at = now() - interval '120 days' WHERE id=$1`, [cust.requirementId]);
    await c.pg.query(`ALTER TABLE property_requirements ENABLE TRIGGER USER`);
    return c.eq(await q1(`SELECT status::text s FROM property_requirements WHERE id=$1`, [cust.requirementId]), { s: 'fulfilled' });
  });

  await step(S, 'anyone', 'raw UPDATE / _transition_requirement back to active', 'illegal_transition: terminal states have no way out', async () => {
    const raw = await c.refuses(async () => { await c.pg.query(`UPDATE property_requirements SET status='active' WHERE id=$1`, [cust.requirementId]); }, 'illegal_transition');
    const viaFn = await c.refuses(async () => { await c.pg.query(`SELECT _transition_requirement($1, 'active'::"RequirementStatus", $2)`, [cust.requirementId, w.superAdmin]); }, 'illegal_transition');
    return { ok: raw.ok && viaFn.ok, got: { raw: raw.got, fn: viaFn.got } };
  });

  await step(S, 'customer (signed in)', 'rpc create_inquiry on a new listing', 'same customer, a NEW requirement; the old one stays fulfilled', async () => {
    const r = await rpc<{ requirement_id: string }>(cust.profileId, 'create_inquiry', { p_listing_id: T(l2, 'uuid'), p_device_id: T('dev-H', 'text'), p_ip: T(null, 'text') });
    const row = await q1<{ fresh: boolean; old: string; customers: number; reqs: number; st: string }>(
      `SELECT $1::uuid <> $2::uuid fresh, (SELECT status::text FROM property_requirements WHERE id=$2) old,
              (SELECT count(DISTINCT customer_id)::int FROM customer_contacts WHERE kind='phone' AND value=$4) customers,
              (SELECT count(*)::int FROM property_requirements WHERE customer_id=$3) reqs, (SELECT status::text FROM property_requirements WHERE id=$1) st`,
      [r.requirement_id, cust.requirementId, cust.customerId, cust.phone]);
    return { ok: row.fresh && row.old === 'fulfilled' && row.customers === 1 && row.reqs === 2 && row.st !== 'fulfilled', got: row };
  });
}

// ===========================================================================
// Edge cases
// ===========================================================================

async function edgeCases(c: Ctx, w: World) {
  const S = 'Edge cases';
  const { step, q1 } = c;

  // 1. duplicate submissions within seconds
  await step(S, '6 guests, same phone, in parallel', 'rpc create_find_me_request x6', 'ONE customer', async () => {
    const ph = phone();
    const res = await Promise.allSettled(Array.from({ length: 6 }, (_, i) =>
      rpc(null, 'create_find_me_request', { p_contact: T(ph, 'text'), p_name: T('Dup D.', 'text'), p_purpose: T('rent', 'text'), p_sub_city_id: T(w.sub, 'uuid'), p_device_id: T(`dup-${i}`, 'text') })));
    const row = await q1<{ customers: number; reqs: number }>(
      `SELECT (SELECT count(DISTINCT customer_id)::int FROM customer_contacts WHERE kind='phone' AND value=$1) customers,
              (SELECT count(*)::int FROM property_requirements r JOIN customer_contacts k ON k.customer_id=r.customer_id AND k.kind='phone' AND k.value=$1) reqs`, [ph]);
    return { ok: row.customers === 1, got: { ...row, ok_calls: res.filter((r) => r.status === 'fulfilled').length } };
  });

  // 6. concurrent intake agents on one phone
  await step(S, 'two intake agents, same phone, in parallel', 'logInboundInquiry x2', 'ONE customer', async () => {
    const ph = phone();
    const res = await Promise.allSettled([w.intake, w.intake2].map(async (p) =>
      logInboundInquiry({ channel: 'phone_call', phone: ph, name: 'Concurrent C.', criteria: { purpose: 'rent', sub_city_id: w.sub }, disposition: 'no_answer' }, await actorOf(p))));
    const row = await q1<{ customers: number }>(`SELECT count(DISTINCT customer_id)::int customers FROM customer_contacts WHERE kind='phone' AND value=$1`, [ph]);
    return { ok: row.customers === 1, got: { ...row, results: res.map((r) => r.status) } };
  });

  // 7. two admins reassigning simultaneously
  {
    const l = await managedListing(c, w, 'Edge — reassign');
    const cust = await activeCustomer(c, w, l, 'Race R.', { advisorId: w.advA });
    await step(S, 'City Admin + SubCity Admin, in parallel', 'reassignRequirement x2 (same expectedCurrent)', 'exactly one wins, the other assignment_conflict', async () => {
      const res = await Promise.allSettled([
        reassignRequirement(cust.requirementId, w.advB, 'race 1', await actorOf(w.cityAdmin), { expectedCurrent: w.advA }),
        reassignRequirement(cust.requirementId, w.advC, 'race 2', await actorOf(w.subAdmin), { expectedCurrent: w.advA }),
      ]);
      const won = res.filter((r) => r.status === 'fulfilled').length;
      const lost = res.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
      const code = lost ? c.codeOf(lost.reason) : 'none';
      const ev = await q1<{ n: number }>(`SELECT count(*)::int n FROM requirement_advisor_events WHERE requirement_id=$1 AND from_advisor_id=$2`, [cust.requirementId, w.advA]);
      return { ok: won === 1 && code.includes('assignment_conflict') && ev.n === 1, got: { won, loser: code, events: ev.n } };
    });
  }

  // 8. two near-simultaneous offer responses
  {
    const l = await managedListing(c, w, 'Edge — double respond');
    const cust = await activeCustomer(c, w, l, 'Dbl D.', { advisorId: w.advA });
    const o = await submitOffer(cust.profileId, l, '21000');
    await step(S, 'Premium Broker, twice in parallel', 'respond_offer(accept) + respond_offer(decline)', 'one wins; the other is not_your_turn / offer_closed', async () => {
      const res = await Promise.allSettled([respond(w.broker, o, 'accept'), respond(w.broker, o, 'decline')]);
      const won = res.filter((r) => r.status === 'fulfilled').length;
      const lost = res.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
      const code = lost ? c.codeOf(lost.reason) : 'none';
      return { ok: won === 1 && /not_your_turn|offer_closed/.test(code), got: { won, loser: code, final: await status(c, 'offers', o) } };
    });
  }

  // 2. property becomes unavailable mid-flow
  {
    const l = await managedListing(c, w, 'Edge — goes off market');
    const cust = await activeCustomer(c, w, l, 'Gone G.', { advisorId: w.advA });
    const actA = await actorOf(w.advA);
    const offer = await submitOffer(cust.profileId, l, '20000');
    const sid = (await bookShowing(cust.requirementId, l, w.advA, nextSlot(), actA)).showingId;
    await step(S, 'advisor', 'reportListingUnavailable(already_rented)', 'shortlist unavailable, offer rejected, showing cancelled, requirement still live', async () => {
      await reportListingUnavailable(l, 'already_rented', actA, { requirementId: cust.requirementId });
      const row = await q1<{ sl: string; o: string; s: string; r: string }>(
        `SELECT (SELECT status::text FROM requirement_listings WHERE requirement_id=$1 AND listing_id=$2) sl, (SELECT status::text FROM offers WHERE id=$3) o,
                (SELECT status::text FROM showing_requests WHERE id=$4) s, (SELECT status::text FROM property_requirements WHERE id=$1) r`, [cust.requirementId, l, offer, sid]);
      return { ok: row.sl === 'unavailable' && ['rejected', 'declined', 'withdrawn', 'expired'].includes(row.o) && row.s === 'cancelled' && row.r === 'active', got: row };
    });
  }

  // 5. showing cancellation by the customer
  {
    const l = await managedListing(c, w, 'Edge — customer cancels');
    const l2 = await managedListing(c, w, 'Edge — customer cancels (offer)');
    const cust = await activeCustomer(c, w, l, 'Cancel C.', { advisorId: w.advA });
    const offer = await submitOffer(cust.profileId, l2, '20000');
    const sid = (await bookShowing(cust.requirementId, l, w.advA, nextSlot(), await actorOf(w.advA))).showingId;
    await step(S, 'customer', 'rpc cancel_showing', 'showing cancelled; the offer is unaffected; requirement active', async () => {
      await rpc(cust.profileId, 'cancel_showing', { p_showing_id: T(sid, 'uuid') });
      const row = await q1<{ s: string; o: string; r: string }>(
        `SELECT (SELECT status::text FROM showing_requests WHERE id=$1) s, (SELECT status::text FROM offers WHERE id=$2) o, (SELECT status::text FROM property_requirements WHERE id=$3) r`, [sid, offer, cust.requirementId]);
      return c.eq(row, { s: 'cancelled', o: 'submitted', r: 'active' });
    });
  }

  // 4. offer expiry
  {
    const l = await managedListing(c, w, 'Edge — offer expires');
    const cust = await activeCustomer(c, w, l, 'Expire E.', { advisorId: w.advA });
    const o = await submitOffer(cust.profileId, l, '20000');
    await step(S, 'scheduler', 'runOfferSlaCron() twice: idle 31 days -> ghost, then ghost 6 days old -> exit', 'offer expired (ghost_exit); the requirement stays active', async () => {
      await c.pg.query(`UPDATE offers SET updated_at = now() - interval '31 days', created_at = now() - interval '31 days' WHERE id=$1`, [o]);
      await runOfferSlaCron(); // stamps ghost_at; the ladder never expires in the same pass
      const ghosted = await q1<{ g: boolean; s: string }>(`SELECT ghost_at IS NOT NULL g, status::text s FROM offers WHERE id=$1`, [o]);
      await c.pg.query(`UPDATE offers SET ghost_at = now() - interval '6 days' WHERE id=$1`, [o]);
      await runOfferSlaCron();
      const row = await q1<{ o: string; reason: string | null; r: string }>(
        `SELECT (SELECT status::text FROM offers WHERE id=$1) o, (SELECT close_reason::text FROM offers WHERE id=$1) reason, (SELECT status::text FROM property_requirements WHERE id=$2) r`, [o, cust.requirementId]);
      return { ok: ghosted.g && ghosted.s === 'submitted' && row.o === 'expired' && row.r === 'active', got: { after_first_run: ghosted, ...row } };
    });
  }

  // 9 + 10. two tenants sign near-simultaneously; wrong serial
  {
    const l = await managedListing(c, w, 'Edge — two tenants sign');
    const c1 = await activeCustomer(c, w, l, 'Sign S1', { advisorId: w.advA });
    const c2 = await activeCustomer(c, w, l, 'Sign S2', { advisorId: w.advB });
    await runShowing(c, w, c1.requirementId, l, w.advA, w.advA);
    await runShowing(c, w, c2.requirementId, l, w.broker, w.advB); // broker executes -> broker is a capturer for offer 2
    const o1 = await acceptedOffer(c, w, c1, l, '25000');
    const o2 = await acceptedOffer(c, w, c2, l, '26000');
    const draft = (by: string, offer: string, tenant: string, ph: string) =>
      rpc<{ id: string }>(by, 'save_agreement_draft', {
        p_client_draft_id: T(`race-${offer}`, 'text'),
        p_payload: T({ offer_id: offer, owner_name: 'E2E Owner', owner_phone: '+251911000002', tenant_name: tenant, tenant_phone: ph, agreed_amount: '25000' }, 'jsonb'),
      });
    const a1 = await draft(w.advA, o1, 'S1', c1.phone);
    const a2 = await draft(w.broker, o2, 'S2', c2.phone);
    await step(S, 'advisor-captured and broker-captured agreement, in parallel', 'mark_agreement_tenant_signed x2 on one single-unit listing', 'both signatures recorded; first wins the reserve; the second leaves a reservation_conflicts row', async () => {
      const at = new Date().toISOString();
      const res = await Promise.allSettled([
        rpc(w.advA, 'mark_agreement_tenant_signed', { p_agreement_id: T(a1.id, 'uuid'), p_occurred_at: T(at, 'timestamptz') }),
        rpc(w.broker, 'mark_agreement_tenant_signed', { p_agreement_id: T(a2.id, 'uuid'), p_occurred_at: T(at, 'timestamptz') }),
      ]);
      const row = await q1<{ l: string; signed: number; conflicts: number }>(
        `SELECT (SELECT status::text FROM listings WHERE id=$1) l, (SELECT count(*)::int FROM agreements WHERE id IN ($2,$3) AND tenant_signed_at IS NOT NULL) signed,
                (SELECT count(*)::int FROM reservation_conflicts WHERE listing_id=$1) conflicts`, [l, a1.id, a2.id]);
      return { ok: row.l === 'reserved' && row.signed === 2 && row.conflicts === 1, got: { ...row, calls: res.map((r) => r.status) } };
    });
  }
  {
    const l = await managedListing(c, w, 'Edge — wrong serial');
    const cust = await activeCustomer(c, w, l, 'Serial S.', { advisorId: w.advA });
    await runShowing(c, w, cust.requirementId, l, w.advA, w.advA);
    const offer = await acceptedOffer(c, w, cust, l, '25000');
    const { serial } = await captureAgreement(c, w, offer, w.advA);
    const other = await allocatedCode(c, w, w.broker);
    await step(S, 'Premium Broker (closer)', 'close_broker_deal_v2 with a different serial', 'code_mismatch; nothing consumed; no deal', async () => {
      const r = await c.refuses(() => closeDeal(w.broker, offer, other), 'code_mismatch');
      const row = await q1<{ bound: string; other: string; deals: number }>(
        `SELECT (SELECT status::text FROM agreement_codes WHERE serial_number=$1) bound, (SELECT status::text FROM agreement_codes WHERE serial_number=$2) other,
                (SELECT count(*)::int FROM listing_transactions WHERE offer_id=$3) deals`, [serial, other, offer]);
      return { ok: r.ok && row.bound === 'bound_to_agreement' && row.other === 'allocated_to_actor' && row.deals === 0, got: { error: r.got, ...row } };
    });
  }

  // 3. advisor revoked -> auto-reassign (last: it takes an advisor out of the pool)
  {
    const { staff } = await import('../../packages/api/src/__tests__/db-harness');
    const x = await staff.advisor(c.pg, w.sub, 'active', 'E2E Advisor X (to be revoked)');
    const l = await managedListing(c, w, 'Edge — advisor revoked');
    const cust = await activeCustomer(c, w, l, 'Revoked R.', { advisorId: x });
    await step(S, 'City Admin', 'revoke the advisor, handleAdvisorAssignmentChange(revoked)', 'the live requirement moves to another ACTIVE advisor, with an event row', async () => {
      await c.pg.query(`UPDATE profiles SET assignment_status='revoked' WHERE id=$1`, [x]);
      await c.pg.query(`UPDATE advisor_profiles SET assignment_status='revoked' WHERE id=$1`, [x]);
      const r = await handleAdvisorAssignmentChange(x, 'revoked', { actorId: w.cityAdmin });
      const row = await q1<{ adv: string; active: boolean; ev: number }>(
        `SELECT r.current_advisor_id adv, p.assignment_status = 'active' active,
                (SELECT count(*)::int FROM requirement_advisor_events WHERE requirement_id=r.id AND from_advisor_id=$2) ev
           FROM property_requirements r JOIN profiles p ON p.id=r.current_advisor_id WHERE r.id=$1`, [cust.requirementId, x]);
      return { ok: row.adv !== x && row.active && row.ev >= 1, got: { ...row, moved: r.reassigned.length } };
    });
  }

  // 11. legacy URL
  await step(S, 'portal config + legacy_record_map', '/admin/leads/<old id> -> /admin/legacy/leads/<id> -> resolveLegacyRecord', 'redirects to the mapped requirement page', async () => {
    const cfg = readFileSync(new URL('../../apps/portal/next.config.ts', import.meta.url), 'utf8');
    const hasRedirect = cfg.includes("source: '/:locale(en|am)/admin/leads/:id', destination: '/:locale/admin/legacy/leads/:id'");
    const map = await q1<{ source_id: string; target_id: string }>(
      `SELECT source_id, target_id FROM legacy_record_map WHERE source_table='leads' AND relation='requirement' AND target_table='property_requirements' LIMIT 1`);
    const target = await q1<{ n: number }>(`SELECT count(*)::int n FROM property_requirements WHERE id=$1`, [map.target_id]);
    return { ok: hasRedirect && target.n === 1, got: { redirect_rule_present: hasRedirect, would_redirect_to: `/admin/requirements/${map.target_id}`, target_exists: target.n === 1 } };
  });
}
