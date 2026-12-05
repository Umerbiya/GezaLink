/**
 * How a domain function refuses, and how an action turns that into a
 * `ServerActionResult`.
 *
 * ---------------------------------------------------------------------------
 * Why a second error type at all
 * ---------------------------------------------------------------------------
 * Stage 2 architecture rule 4: **error codes are API.** The bare snake_case text
 * a domain function raises is the same string the SQL core raises
 * (`illegal_transition`, `customer_merged`, `assignment_conflict`), and six
 * client-side copy maps in the two Expo apps index on exactly those strings.
 * `AppError`'s `code` is a fixed union of fifteen portal-shaped codes
 * (`VALIDATION_ERROR`, `CONFLICT`, …) and cannot carry them.
 *
 * So a domain function raises a `DomainError` whose `code` is the wire string,
 * and the action layer maps it to an `AppError` for the portal while keeping that
 * string in `message`. Nothing is rewritten or prettified on the way through
 * (CLAUDE.md: "Never rewrite or prettify one").
 *
 * ---------------------------------------------------------------------------
 * Which `AppErrorCode` a bare code becomes
 * ---------------------------------------------------------------------------
 * `CODE_STATUS` is the only mapping table. A code that is not listed becomes
 * `CONFLICT` — "the request was well formed, the state said no" — which is the
 * honest default for a workflow refusal and never claims the caller is
 * unauthorized. Authorization has its own path: `PermissionDeniedError` already
 * carries `appError('FORBIDDEN', …)`, and `toAppError` passes it straight
 * through.
 *
 * **Deviation from stage-2.md §2.2's module list**, which names thirteen
 * `domain/*` feature modules and neither this nor `./actor.ts`. Both are
 * infrastructure those thirteen assume rather than features of their own;
 * recorded in `runbook.md` §Phase 2.2.
 */

import { appError, type AppError, type AppErrorCode, type ServerActionResult } from '../errors';
import { extractPgMessage } from '../rpc-error';
import { isPermissionDenied } from './permissions';

/**
 * A workflow refusal, identified by its wire code.
 *
 * `data` carries whatever the caller is allowed to act on — the other customer's
 * id on `contact_belongs_to_other_customer`, for instance, which
 * `addCustomerContact` attaches only for an actor who may actually merge.
 */
export class DomainError extends Error {
  /** Bare snake_case, verbatim on the wire. */
  readonly code: string;
  readonly detail?: string;
  readonly data?: Record<string, unknown>;

  constructor(code: string, opts: { detail?: string; data?: Record<string, unknown> } = {}) {
    super(code);
    this.name = 'DomainError';
    this.code = code;
    this.detail = opts.detail;
    this.data = opts.data;
  }
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}

/**
 * Codes whose portal shape is not `CONFLICT`. Deliberately short: a code earns a
 * row here only when the portal must render it differently (a 404 page, a field
 * error, a re-auth prompt), never to make the message read better.
 */
const CODE_STATUS: Record<string, AppErrorCode> = {
  // Not found.
  customer_not_found: 'NOT_FOUND',
  contact_not_found: 'NOT_FOUND',
  profile_not_found: 'NOT_FOUND',
  listing_not_found: 'NOT_FOUND',
  requirement_not_found: 'NOT_FOUND',
  inquiry_not_found: 'NOT_FOUND',
  showing_not_found: 'NOT_FOUND',
  offer_not_found: 'NOT_FOUND',
  agreement_not_found: 'NOT_FOUND',
  not_found: 'NOT_FOUND',
  // v2 S3.1
  revision_not_found: 'NOT_FOUND',
  media_not_found: 'NOT_FOUND',
  guest_token_invalid: 'NOT_FOUND',
  otp_rate_limited: 'RATE_LIMITED',
  link_rate_limited: 'RATE_LIMITED',
  shortlist_entry_not_found: 'NOT_FOUND',
  verification_not_found: 'NOT_FOUND',
  // v2 S4.7
  order_not_found: 'NOT_FOUND',
  invoice_not_found: 'NOT_FOUND',

  // Malformed input — a field is wrong, not the state.
  invalid_input: 'VALIDATION_ERROR',
  invalid_phone: 'VALIDATION_ERROR',
  invalid_email: 'VALIDATION_ERROR',
  invalid_telegram: 'VALIDATION_ERROR',
  customer_key_required: 'VALIDATION_ERROR',
  customer_name_required: 'VALIDATION_ERROR',
  contact_required: 'VALIDATION_ERROR',
  reason_required: 'VALIDATION_ERROR',
  note_required: 'VALIDATION_ERROR',
  block_reason_required: 'VALIDATION_ERROR',
  code_required: 'VALIDATION_ERROR',
  // Phase 2.6: a showing's slot or input is wrong, not the state.
  slot_in_past: 'VALIDATION_ERROR',
  code_mismatch: 'VALIDATION_ERROR',
  // Phase 2.3: a listing-less requirement needs a sub-city once more than one
  // city is active, because property_requirements.city_id is NOT NULL.
  sub_city_required: 'VALIDATION_ERROR',
  // v2 S3.1: the submit gate, the closing outcome, the media key and the review reason are input, not state.
  incomplete_listing: 'VALIDATION_ERROR',
  invalid_outcome: 'VALIDATION_ERROR',
  invalid_reason: 'VALIDATION_ERROR',
  invalid_media_key: 'VALIDATION_ERROR',
  invalid_business_name: 'VALIDATION_ERROR',
  invalid_date: 'VALIDATION_ERROR',
  invalid_slug: 'VALIDATION_ERROR',
  invalid_about: 'VALIDATION_ERROR',
  invalid_sub_city: 'VALIDATION_ERROR',
  invalid_website: 'VALIDATION_ERROR',
  invalid_languages: 'VALIDATION_ERROR',
  too_many_photos: 'VALIDATION_ERROR',
  // v2 S3.4: a verification's documents, dates and names are input, not state.
  invalid_document_type: 'VALIDATION_ERROR',
  invalid_document_no: 'VALIDATION_ERROR',
  invalid_name: 'VALIDATION_ERROR',
  invalid_tin: 'VALIDATION_ERROR',
  invalid_expiry: 'VALIDATION_ERROR',
  expiry_required: 'VALIDATION_ERROR',
  invalid_evidence_key: 'VALIDATION_ERROR',
  invalid_evidence_count: 'VALIDATION_ERROR',
  unsupported_format: 'VALIDATION_ERROR',
  file_too_large: 'VALIDATION_ERROR',
  // S6.1: the admin console's flags and settings.
  flag_not_found: 'NOT_FOUND',
  invalid_audience: 'VALIDATION_ERROR',
  unknown_setting: 'VALIDATION_ERROR',
  // S6.2: the users and staff consoles.
  user_not_found: 'NOT_FOUND',
  non_staff_target: 'FORBIDDEN',
  invalid_role: 'VALIDATION_ERROR',

  // Authorization raised in SQL rather than by the matrix.
  unauthenticated: 'UNAUTHENTICATED',
  not_a_customer: 'FORBIDDEN',
  forbidden: 'FORBIDDEN',
  phone_not_verified: 'FORBIDDEN',
  wrong_account_type: 'FORBIDDEN',
  not_executor: 'FORBIDDEN',
  not_agreement_capturer: 'FORBIDDEN',
  advisor_cannot_act_for_property_side: 'FORBIDDEN',

  rate_limited: 'LEAD_VELOCITY_EXCEEDED',
};

/** The `AppError` a bare code becomes. Unlisted ⇒ `CONFLICT`. */
export function domainAppError(code: string, message?: string): AppError {
  // `message` stays the bare code by default so a client switching on the text
  // keeps working whichever layer it reads.
  return appError(CODE_STATUS[code] ?? 'CONFLICT', message ?? code);
}

/**
 * Map anything a domain call can throw to an `AppError`.
 *
 * Three kinds arrive here, in order of specificity:
 *  1. `PermissionDeniedError` — already an `AppError('FORBIDDEN')`, passed through.
 *  2. `DomainError` — mapped by `CODE_STATUS`, code preserved in `message`.
 *  3. anything else — including a Prisma-wrapped `RAISE EXCEPTION` from a core
 *     SQL function, whose bare code `extractPgMessage` recovers. A wrapper string
 *     that is not a bare code (a real driver failure) is logged and becomes
 *     `INTERNAL`, because reporting a connection error as a workflow refusal is
 *     how a bug gets closed as "expected".
 */
export function toAppError(e: unknown, context: string): AppError {
  if (isPermissionDenied(e)) return e.appError;
  if (isDomainError(e)) return domainAppError(e.code, e.code);

  const raw = extractPgMessage(e);
  if (/^[a-z][a-z0-9_]{2,63}$/.test(raw)) return domainAppError(raw, raw);

  console.error(`[${context}] failed`, e);
  return appError('INTERNAL', 'Something went wrong.');
}

/** `toAppError`, as the `ServerActionResult` an action returns. */
export function domainFailure(e: unknown, context: string): ServerActionResult<never> {
  return { data: null, error: toAppError(e, context) };
}

/** The data a `DomainError` chose to expose, for an action that forwards it. */
export function domainErrorData(e: unknown): Record<string, unknown> | undefined {
  return isDomainError(e) ? e.data : undefined;
}
