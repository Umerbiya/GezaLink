/**
 * Offers for phone-only customers (Oct-19 plan P3.3, audit D1). Approved rules, 2026-10-21:
 *
 *   1. An OTP the customer reads back over the phone is the proof of consent for drafting.
 *   2. The guest's `confirm_offer_draft` is a one-time token page reached by SMS link.
 *   3. Only the requirement's advisor, an intake agent or City Admin of its city, and a
 *      super_admin may trigger the OTP or draft for a guest. Brokers are refused (matrix rows
 *      `offer.guest_verify` / `offer.guest_draft`; SQL `_guest_offer_authority` is the same rule).
 *
 * The OTP and the link token are generated HERE, handed to a service_role-only SQL function that
 * stores only a salted hash (OTP) or a hash (token), and sent to the customer's phone. They are
 * never returned to the staff member and never written to `notification_logs` (which would keep
 * them in clear), which is why the SMS goes through `sendSms` directly and not
 * `dispatchNotification`. The staff member's side is `verify_customer_phone_otp` and
 * `draft_offer_for_guest`, called as them.
 *
 * Contact exchange is untouched: `get_offer_contact` still needs an accepted offer, and the
 * anti-leakage moment is still the agreement reaching `filled`.
 */
import { randomBytes, randomInt } from 'node:crypto';

import { prisma } from '@Gezalink/database';

import { portalOrigin } from '../email';
import { callRpcAs } from '../rpc-core';
import { extractPgMessage } from '../rpc-error';
// `sendAuthOtpSms` logs the delivery (provider, segments) but never the body, which carries the
// code or the token. `sendSms` plus `dispatchNotification` would store it in notification_logs.
import { sendAuthOtpSms as sendSms } from '../sms';
import { checkRateLimit, getOtpRequestLimit } from '../public/rate-limit';
import type { Db } from './customers';
import { DomainError } from './errors';
import { assertCan, type Actor, type ResourceScope } from './permissions';

const BARE_CODE = /^[a-z][a-z0-9_]{2,63}$/;
const DECIMAL_2 = /^[0-9]+(\.[0-9]{1,2})?$/;

async function rpcAsActor<T>(actor: Actor, fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await callRpcAs<T>({ id: actor.id }, fn, args);
  if (res.error) {
    if (BARE_CODE.test(res.error.message)) throw new DomainError(res.error.message);
    throw new Error(`[guest-offers] ${fn} failed: ${res.error.message}`);
  }
  return res.data as T;
}

/** A service_role SQL function (the pooled Prisma connection), mapping a raised code to a DomainError. */
async function internal<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const code = extractPgMessage(e);
    if (BARE_CODE.test(code)) throw new DomainError(code);
    throw e;
  }
}

async function requirementScopeFor(db: Db, requirementId: string): Promise<ResourceScope> {
  const r = await db.propertyRequirement.findUnique({
    where: { id: requirementId },
    select: { status: true, current_advisor_id: true, city_id: true, primary_sub_city_id: true, customer: { select: { profile_id: true } } },
  });
  if (!r) throw new DomainError('requirement_not_found');
  return {
    cityId: r.city_id,
    subCityId: r.primary_sub_city_id,
    currentAdvisorId: r.current_advisor_id,
    requirementStatus: r.status,
    customerProfileId: r.customer.profile_id,
  };
}

const maskPhone = (p: string) => (p.length > 5 ? `${p.slice(0, 4)}…${p.slice(-3)}` : '…');

export interface SendGuestOtpResult {
  /** Masked, so the screen can say where the code went. */
  sentTo: string;
  expiresAt: string;
}

/** Texts a fresh 6-digit code to the guest customer's phone. The code is not returned. */
export async function sendGuestOfferOtp(requirementId: string, actor: Actor, db: Db = prisma): Promise<SendGuestOtpResult> {
  assertCan(actor, 'offer.guest_verify', await requirementScopeFor(db, requirementId));
  try {
    await checkRateLimit(getOtpRequestLimit(), `guest-offer:${requirementId}`);
  } catch {
    throw new DomainError('otp_rate_limited');
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const stored = await internal(async () => {
    const rows = await prisma.$queryRaw<{ r: { phone: string; expires_at: string } }[]>`
      SELECT public._store_customer_phone_otp(${requirementId}::uuid, ${actor.id}::uuid, ${code}::text) AS r`;
    return rows[0].r;
  });
  await sendSms(stored.phone, `Gezalink: your code is ${code}. Read it to your Gezalink agent only if you asked them to make an offer for you. It expires in 10 minutes.`);
  return { sentTo: maskPhone(stored.phone), expiresAt: stored.expires_at };
}

export type VerifyGuestOtpResult =
  | { verified: true }
  | { verified: false; reason: 'otp_invalid' | 'otp_expired' | 'otp_attempts_exceeded' | 'otp_not_requested'; attemptsLeft?: number };

/** The staff member types what the customer read back. A wrong code is a result, not an exception. */
export async function verifyGuestOfferOtp(
  requirementId: string,
  code: string,
  actor: Actor,
  db: Db = prisma,
): Promise<VerifyGuestOtpResult> {
  assertCan(actor, 'offer.guest_verify', await requirementScopeFor(db, requirementId));
  const res = await rpcAsActor<{ verified: boolean; reason?: string; attempts_left?: number }>(actor, 'verify_customer_phone_otp', {
    p_requirement_id: { value: requirementId, cast: 'uuid' },
    p_code: { value: code.trim(), cast: 'text' },
  });
  if (res.verified) return { verified: true };
  return { verified: false, reason: res.reason as never, attemptsLeft: res.attempts_left };
}

export interface GuestOfferTermsInput {
  requirementId: string;
  listingId: string;
  /** ETB decimal string: money never round-trips through a JS number. */
  amount: string;
  occupantCount: number;
  moveInDate: string;
  /** What the customer agreed to on the call. Mandatory. */
  verbalConsent: string;
  leaseDurationMonths?: number | null;
  callReference?: string | null;
}

export interface DraftGuestOfferResult {
  offerId: string;
  /** False when the draft exists but the SMS could not be sent: use `resendGuestOfferLink`. */
  linkSent: boolean;
}

/** Drafts for the guest (needs a fresh verified OTP), then texts the one-time confirmation link. */
export async function draftOfferForGuest(input: GuestOfferTermsInput, actor: Actor, db: Db = prisma): Promise<DraftGuestOfferResult> {
  if (!DECIMAL_2.test(input.amount?.trim() ?? '')) throw new DomainError('invalid_amount');
  const consent = input.verbalConsent?.trim() ?? '';
  if (!consent) throw new DomainError('consent_required');
  assertCan(actor, 'offer.guest_draft', await requirementScopeFor(db, input.requirementId));

  const res = await rpcAsActor<{ offer_id: string; call_record_id: string }>(actor, 'draft_offer_for_guest', {
    p_requirement_id: { value: input.requirementId, cast: 'uuid' },
    p_listing_id: { value: input.listingId, cast: 'uuid' },
    p_amount: { value: input.amount.trim(), cast: 'numeric' },
    p_occupant_count: { value: input.occupantCount, cast: 'integer' },
    p_move_in_date: { value: input.moveInDate, cast: 'date' },
    p_verbal_consent: { value: consent, cast: 'text' },
    p_lease_duration_months: { value: input.leaseDurationMonths ?? null, cast: 'integer' },
    p_call_reference: { value: input.callReference || null, cast: 'text' },
  });

  let linkSent = true;
  try {
    await sendGuestOfferLink(res.offer_id, actor, db);
  } catch (e) {
    console.error('[draftOfferForGuest] could not send the confirmation link:', e);
    linkSent = false;
  }
  return { offerId: res.offer_id, linkSent };
}

/** Issues a fresh 24-hour link (older links stop working) and texts it to the verified phone. */
export async function sendGuestOfferLink(offerId: string, actor: Actor, db: Db = prisma): Promise<{ sentTo: string }> {
  const offer = await db.offer.findUnique({ where: { id: offerId }, select: { requirement_id: true } });
  if (!offer?.requirement_id) throw new DomainError('offer_draft_not_found');
  assertCan(actor, 'offer.guest_draft', await requirementScopeFor(db, offer.requirement_id));

  const token = randomBytes(32).toString('base64url');
  const issued = await internal(async () => {
    const rows = await prisma.$queryRaw<{ r: { phone: string; amount: string; listing_title: string } }[]>`
      SELECT public._issue_offer_guest_token(${offerId}::uuid, ${actor.id}::uuid, ${token}::text) AS r`;
    return rows[0].r;
  });
  const link = `${portalOrigin()}/offer-confirm/${token}`;
  const amount = Number(issued.amount).toLocaleString('en-US');
  await sendSms(
    issued.phone,
    `Gezalink: your agent prepared an offer of ${amount} ETB for "${issued.listing_title}". Review and confirm it here: ${link}`,
  );
  return { sentTo: maskPhone(issued.phone) };
}

/**
 * "Resend link" on a guest draft. Each send texts the customer and voids the previous link, so it is
 * limited per offer (the OTP-request limit, 5 per hour class) to stop a staff screen being used as
 * an SMS cannon at one phone.
 */
export async function resendGuestOfferLink(offerId: string, actor: Actor, db: Db = prisma): Promise<{ sentTo: string }> {
  const offer = await db.offer.findUnique({ where: { id: offerId }, select: { requirement_id: true } });
  if (!offer?.requirement_id) throw new DomainError('offer_draft_not_found');
  // Ask the matrix before spending a limiter token on someone who could not send anyway.
  assertCan(actor, 'offer.guest_draft', await requirementScopeFor(db, offer.requirement_id));
  try {
    await checkRateLimit(getOtpRequestLimit(), `guest-offer-link:${offerId}`);
  } catch {
    throw new DomainError('link_rate_limited');
  }
  return sendGuestOfferLink(offerId, actor, db);
}

/**
 * Withdraws an unconfirmed guest draft and voids its link. Afterwards `get_guest_offer_for_token`
 * and `confirm_guest_offer` answer `guest_token_invalid`, and a new draft for the listing is allowed.
 */
export async function cancelGuestOfferDraft(offerId: string, actor: Actor, db: Db = prisma): Promise<{ offerId: string }> {
  const offer = await db.offer.findUnique({ where: { id: offerId }, select: { requirement_id: true } });
  if (!offer?.requirement_id) throw new DomainError('offer_draft_not_found');
  assertCan(actor, 'offer.guest_cancel', await requirementScopeFor(db, offer.requirement_id));
  await rpcAsActor(actor, 'cancel_guest_offer_draft', { p_offer_id: { value: offerId, cast: 'uuid' } });
  return { offerId };
}

export interface GuestOfferLink {
  offerId: string;
  /** Expiry of the newest unused link; null when none was ever issued or it was voided. */
  expiresAt: string | null;
  /** True while that link can still be opened. */
  live: boolean;
}

/** The guest drafts on a requirement and where their confirmation link stands (secrets never leave SQL). */
export async function listGuestOfferLinks(requirementId: string, actor: Actor, db: Db = prisma): Promise<GuestOfferLink[]> {
  assertCan(actor, 'offer.guest_draft', await requirementScopeFor(db, requirementId));
  const rows = await prisma.$queryRaw<{ offer_id: string; expires_at: Date | null }[]>`
    SELECT o.id AS offer_id,
           (SELECT t.expires_at FROM public.offer_guest_tokens t
             WHERE t.offer_id = o.id AND t.used_at IS NULL ORDER BY t.created_at DESC LIMIT 1) AS expires_at
      FROM public.offers o JOIN public.customers c ON c.id = o.customer_id
     WHERE o.requirement_id = ${requirementId}::uuid AND o.status = 'draft' AND c.profile_id IS NULL`;
  const now = Date.now();
  return rows.map((r) => ({
    offerId: r.offer_id,
    expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
    live: r.expires_at ? new Date(r.expires_at).getTime() > now : false,
  }));
}

// ---------------------------------------------------------------------------
// The public confirm page (no actor: the token is the credential)
// ---------------------------------------------------------------------------

export interface GuestOfferSummary {
  offerId: string;
  listingTitle: string;
  amount: string;
  occupantCount: number;
  moveInDate: string | null;
  leaseDurationMonths: number | null;
  expiresAt: string;
  listingAvailable: boolean;
}

export async function getGuestOfferForToken(token: string): Promise<GuestOfferSummary> {
  const r = await internal(async () => {
    const rows = await prisma.$queryRaw<{ r: Record<string, unknown> }[]>`
      SELECT public.get_guest_offer_for_token(${token}::text) AS r`;
    return rows[0].r;
  });
  return {
    offerId: String(r.offer_id),
    listingTitle: String(r.listing_title),
    amount: String(r.amount),
    occupantCount: Number(r.occupant_count),
    moveInDate: (r.move_in_date as string | null) ?? null,
    leaseDurationMonths: (r.lease_duration_months as number | null) ?? null,
    expiresAt: String(r.expires_at),
    listingAvailable: Boolean(r.listing_available),
  };
}

export async function confirmGuestOffer(token: string): Promise<{ offerId: string }> {
  const r = await internal(async () => {
    const rows = await prisma.$queryRaw<{ r: { offer_id: string } }[]>`
      SELECT public.confirm_guest_offer(${token}::text) AS r`;
    return rows[0].r;
  });
  return { offerId: r.offer_id };
}
