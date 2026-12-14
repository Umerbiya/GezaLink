/**
 * The error contract — migration plan §3.4, "the easily-missed regression".
 *
 * ---------------------------------------------------------------------------
 * What the clients actually do with an error
 * ---------------------------------------------------------------------------
 * `partner-app/src/services/rpc.ts` holds a `MESSAGES` map and looks the server's
 * error text up in it **as a key**:
 *
 *     const { data, error } = await supabase.rpc(fn, args);
 *     if (error) return { data: null, error: MESSAGES[error.message] ?? … };
 *
 * `marketplace-app` does the same in five more places (`offers-repo`,
 * `owner-listings-repo`, `boost-repo`, `contact`, `find-me`). Between them that is
 * **56 keys** — `slot_taken`, `code_mismatch`, `counter_limit_reached`,
 * `offer_too_low`, `code_already_consumed`, … — and each one is the *bare* text of
 * a `RAISE EXCEPTION` in a SQL function body.
 *
 * PostgREST put that bare text in `error.message`. So must this API, or every one
 * of those 56 lookups misses and the user sees a raw code — or worse, the generic
 * "Something went wrong" that hides a precise, actionable message like "That time
 * slot is no longer available."
 *
 * The response envelope therefore carries the code in **both** fields:
 *
 *     4xx → { "data": null, "error": "slot_taken", "message": "slot_taken" }
 *
 * `error` is what the plan's envelope specifies and what a future typed client
 * reads. `message` exists so a client that keeps doing `MESSAGES[error.message]`
 * — which is what both apps do today, and what Phase 8 will migrate *gradually* —
 * keeps matching without a single edit. Carrying both is three bytes and removes
 * a whole class of cutover breakage.
 *
 * ---------------------------------------------------------------------------
 * Three codes in the clients that no live function raises
 * ---------------------------------------------------------------------------
 * The plan's exit criterion is *"Every `partner-app` `MESSAGES` key is
 * producible"*. 53 of 56 are: they appear verbatim in a `RAISE EXCEPTION` in
 * `infra/postgres/extracted/functions.sql`. Three do not appear anywhere in the
 * live function bodies:
 *
 *     blocked_by_admin      not_premium      slot_not_available
 *
 *
 * They were not producible through PostgREST either — they are dead keys in the
 * mobile apps, copy for a code that either never shipped or was renamed. The
 * contract test asserts the 53 real ones pass through and records these three as
 * dead rather than inventing a path that raises them, because a test that fakes
 * its subject is worse than one that admits a gap.
 * See `docs/api/phase-3-findings.md` §3.
 *
 * ---------------------------------------------------------------------------
 * Status codes
 * ---------------------------------------------------------------------------
 * PostgREST derived HTTP status from the SQLSTATE (`P0001` → 400, `P0002` → 404,
 * …). The clients ignore status entirely — they switch on the body — but proxies,
 * retry logic and any future consumer do not, so codes are mapped to the status
 * that describes them. The mapping is by *code*, not by SQLSTATE, because the
 * function bodies are inconsistent about which SQLSTATE they attach and the code
 * is the thing that is actually meaningful.
 */

export type ErrorBody = {
  data: null;
  /** The bare RAISE code. The plan's envelope field. */
  error: string;
  /** The same string, so existing `MESSAGES[error.message]` lookups keep working. */
  message: string;
  /**
   * What the caller may act on, for the few refusals that carry it (`incomplete_listing` lists the `missing` fields). Absent
   * on every other error, so a client that does not know the field never sees it (v2 S3.1, from a `DomainError`'s `data`).
   */
  details?: Record<string, unknown>;
};

export type HttpError = { status: number; body: ErrorBody };

/** 401 — no session where one is required, or the database said so itself. */
const UNAUTHENTICATED = new Set(['unauthenticated', 'not_authenticated']);

/** 403 — authenticated, but not allowed. */
const FORBIDDEN = new Set([
  'forbidden',
  // v2 (S1.6, spec roles-and-permissions §1): a suspended user can read their own data; every write is refused with this.
  'account_suspended',
  // R3.1: deleting an account needs a sign-in from the last few minutes, and a deleted account cannot delete itself again.
  'reauth_required',
  'account_deleted',
  // dec-8 M6: a paid action whose release flag (`v2_billing`, `v2_boosts`, `v2_subscriptions`) is off.
  'feature_disabled',
  'unauthorized',
  'not_broker',
  'not_premium',
  'not_call_center',
  'not_an_owner',
  'broker_not_allowed',
  'blocked_by_admin',
  'not_your_offer',
  'wrong_owner',
  'own_listing',
  'not_high_value',
  'consent_required',
  'tc_required',
  // v2 S3.1: a lister must have a verified phone before they submit or renew (spec listing-lifecycle §1).
  'phone_not_verified',
  // v2 S3.4: an identity check is for an individual, a business licence for an agency.
  'wrong_account_type',
  // v2 S5.4: the 30 / 90 day trend, the sources and the benchmark are for plans with analytics.
  'analytics_not_in_plan',
  // Stage 2 (workflow rewrite): role/ownership gates of the requirement model.
  'not_a_customer',
  'not_executor',
  'executor_frozen',
  'executor_not_eligible',
  'not_agreement_capturer',
  'advisor_cannot_act_for_property_side',
]);

/** 404 — the thing is not there, or is not visible to this caller. */
const NOT_FOUND = new Set([
  'not_found',
  'listing_not_found',
  // v2 S3.1
  'revision_not_found',
  'media_not_found',
  // v2 S3.4
  'verification_not_found',
  // v2 S4.2: an order that is not the caller's reads back as absent
  'order_not_found',
  // v2 S5.1: a thread or a message that is not the caller's reads back as absent
  'conversation_not_found',
  'message_not_found',
  'showing_not_found',
  'offer_not_found',
  // v2 S5.3: a viewing that is not the caller's reads back as absent
  'viewing_not_found',
  // v2 S7.1 (IDOR sweep): an invoice or a plan subscription that is not the caller's reads back as absent too, not as bad input
  'invoice_not_found',
  'subscription_not_found',
  'lead_not_found',
  'profile_not_found',
  'unknown_code',
  'no_code',
  'no_route',
  'tenant_not_registered',
  'no_commission_rule',
  'no_agreement_for_actor',
  'requirement_not_found',
  'offer_draft_not_found',
  'customer_not_registered',
]);

/**
 * 409 — the request is well-formed but conflicts with current state. This is the
 * bucket that matters most for retry behaviour: a client must not retry
 * `offer_exists` or `code_already_consumed`.
 */
const CONFLICT = new Set([
  'already_broker',
  'already_finished',
  'application_pending',
  'duplicate_application',
  'boost_pending',
  'offer_exists',
  'offer_closed',
  'not_your_turn',
  'not_accepted',
  'not_started',
  'not_pending',
  'slot_taken',
  'slot_not_available',
  'code_already_consumed',
  'code_voided',
  'code_required',
  'counter_limit_reached',
  'invalid_state',
  'invalid_status',
  'listing_not_active',
  'listing_not_available',
  'listing_has_active_deal',
  'lead_closed',
  'video_already_exists',
  // v2 S3.1: the pending edit was already reviewed or withdrawn.
  'revision_not_pending',
  // v2 S4.4: a receipt is with Finance, so the listing waiting on the order cannot be taken back until they decide.
  'payment_under_review',
  // v2 S4.5: a boost the listing already has, a second Refresh inside 24 hours, a listing that is not live.
  'boost_already_applied',
  'refresh_too_soon',
  'listing_not_boostable',
  // v2 S3.4: one document of a kind is waiting for review at a time, and a live approval is not submitted again.
  'verification_pending',
  'already_verified',
  // v2 S5.1: a thread the listing left (or a block closed) refuses sends and edits; the editing window shut; the message was already sent.
  'conversation_closed',
  'conversation_blocked',
  'edit_window_closed',
  'delete_window_closed',
  'listing_unavailable',
  // v2 S5.2: an offer that is no longer open, the other side's turn, a second open offer on one listing, the counter cap, an accepted rival.
  'offer_not_open',
  'offer_not_your_turn',
  'offer_already_open',
  'offer_counter_cap_reached',
  'listing_under_offer',
  // v2 S5.3: a viewing that is no longer open, the other side's turn, a second open viewing on one listing, a time that has passed, an outcome
  // recorded before the slot ended, a calendar file asked of a viewing that is not confirmed.
  'viewing_not_open',
  'viewing_not_your_turn',
  'viewing_already_open',
  'viewing_slot_passed',
  'viewing_not_over',
  'viewing_not_confirmed',
  // v2 S5.5: billing and security notices cannot be switched off.
  'notification_locked',
  // v2 S5.4: the lister's own listing has no number to reveal to its lister; a lister with no number on file.
  'cannot_reveal_own_listing',
  'lister_phone_unavailable',
  'boosting_disabled',
  'subcity_boost_cap_reached',
  'password_already_set',
  // Stage 2: state conflicts in the requirement / offer / agreement lifecycle.
  'requirement_not_active',
  'deal_exists',
  'ambiguous_accepted_offers',
  'offer_not_accepted',
  'agreement_not_ready',
  'code_mismatch',
  'code_not_bound',
  // P4.3: a close by anyone but the capturer-closer must still enter the serial.
  'code_not_entered',
  'agreement_frozen_field',
  // P2.2: one Agreement per offer; the second capturer must open the existing one.
  'agreement_exists',
  // P4.7: disputes and the payout hold.
  'dispute_exists',
  'payout_on_hold',
  'payout_not_disputable',
]);

// v2 S5.1: ten new threads an hour, fifty a day. v2 S5.4: twenty different phone numbers a day.
const RATE_LIMITED = new Set(['rate_limited', 'conversation_limit_reached', 'reveal_limit_reached']);

/** 410 — the feature is retired for good; the client must upgrade (partner-app sunset, S1.2; Stage 2 answers the compatibility-window RPCs with it). */
const GONE = new Set(['gone_upgrade_required']);

/**
 * Everything else a function raises is bad input: `invalid_amount`,
 * `offer_too_low`, `invalid_title`, `deal_expiry_in_past`, `contact_required`,
 * `file_too_large`, … → 422.
 */
const DEFAULT_STATUS = 422;

export function statusForCode(code: string): number {
  if (UNAUTHENTICATED.has(code)) return 401;
  if (FORBIDDEN.has(code)) return 403;
  if (NOT_FOUND.has(code)) return 404;
  if (CONFLICT.has(code)) return 409;
  if (RATE_LIMITED.has(code)) return 429;
  if (GONE.has(code)) return 410;
  return DEFAULT_STATUS;
}

/**
 * Is this string a bare RAISE code, or prose?
 *
 * Not every exception in the database is a code. Three triggers raise sentences
 * — `'invoice_number is immutable'`, `'closing_price is immutable once a deal is
 * closed'`, `'commission_rule_id is frozen once set'` — and a Postgres
 * constraint violation or a connection failure produces a paragraph. Those must
 * not reach a client: a violated check constraint can name a column, a table and
 * a value, and forwarding it verbatim is how a schema leaks out of an error
 * message.
 *
 * A RAISE code in this codebase is lowercase snake_case and short. Anything else
 * is treated as internal and replaced.
 */
const RAISE_CODE = /^[a-z][a-z0-9_]{1,48}$/;

export function isRaiseCode(message: string): boolean {
  return RAISE_CODE.test(message);
}

/** Build the 4xx body for a bare RAISE code. */
export function raiseError(code: string): HttpError {
  return { status: statusForCode(code), body: { data: null, error: code, message: code } };
}

export const INTERNAL_ERROR: HttpError = {
  status: 500,
  body: { data: null, error: 'internal_error', message: 'internal_error' },
};

/**
 * Map an `RpcResult` error — which `callRpcAs` has already unwrapped down to the
 * Postgres message via `extractPgMessage` — onto an HTTP response.
 *
 * Anything that is not a recognisable code becomes a 500 with `internal_error`
 * and is logged server-side with the original text. Both mobile apps already
 * render an unmatched key as "Something went wrong", so this changes nothing the
 * user sees and stops the database from describing itself to the internet.
 */
export function toHttpError(
  message: string,
  log: (msg: string) => void = () => {},
): HttpError {
  if (isRaiseCode(message)) return raiseError(message);
  log(`[errors] non-code error suppressed: ${message}`);
  return INTERNAL_ERROR;
}

/** 422 for a zod failure, in the same envelope. */
export function validationError(detail: string): HttpError {
  return { status: 422, body: { data: null, error: 'invalid_input', message: detail } };
}

/**
 * Anything thrown rather than returned — a driver error, a bug.
 *
 * Always a 500 with `internal_error`: if it reached here it is not a code the
 * clients know how to render, and forwarding the text would leak whatever the
 * exception happened to name. The full error goes to the log.
 *
 * (`invalid_input`, used by the routes for zod failures, is deliberately not a new
 * code — it is already in `partner-app`'s `MESSAGES` as "Please check the
 * information and try again.", so a validation failure at the REST layer renders
 * the same copy a validation failure inside a SQL function always did.)
 */
export function fromThrown(error: unknown, log: (msg: string) => void = () => {}): HttpError {
  log(`[errors] unhandled: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  return INTERNAL_ERROR;
}

export const UNAUTHENTICATED_ERROR: HttpError = raiseError('unauthenticated');

/** 410 for a retired route. Answered before auth and before the database. Unused until Stage 2's stubs. */
export const GONE_ERROR: HttpError = raiseError('gone_upgrade_required');
