export type AppErrorCode =
  // No valid session at all (expired/cleared cookie) — the client re-opens the
  // auth modal and replays the action. Distinct from UNAUTHORIZED, which means
  // a valid session that isn't allowed to touch this resource.
  | 'UNAUTHENTICATED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'INTERNAL'
  | 'COMMISSION_SPLIT_INVALID'
  | 'OWNERSHIP_NOT_VERIFIED'
  | 'IDENTITY_NOT_VERIFIED'
  | 'LEAD_VELOCITY_EXCEEDED'
  | 'LISTING_NOT_ACTIVE'
  | 'TRANSACTION_EXISTS'
  | 'PAYOUT_SELF_APPROVAL'
  | 'BROKER_COMPLIANCE_BLOCKED'
  | 'SUBCITY_MISMATCH'
  | 'BOOST_CAP_REACHED'
  // Financial actions require an in-session password re-entry (§6.7).
  | 'REAUTH_REQUIRED'
  // Actor's role assignment is BLOCKED/REVOKED — excluded from new work (§0.1).
  | 'ASSIGNMENT_BLOCKED'
  // Admin role exists but has no city profile row yet — feature should be hidden.
  | 'NO_CITY_ASSIGNMENT'
  // A named rate limit (public/rate-limit.ts) was exceeded.
  | 'RATE_LIMITED'
  // P4.4: a deal's closing price is outside the variance tolerance and no supervisor has approved it.
  | 'VARIANCE_APPROVAL_REQUIRED';

export interface AppError {
  code: AppErrorCode;
  message: string;
  status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500;
  /** Field-level messages for a VALIDATION_ERROR, keyed by dotted path (P5.4). */
  fields?: Record<string, string>;
}

export type ServerActionResult<T> = 
  | { data: T; error: null }
  | { data: null; error: AppError };

const STATUS_MAP: Record<AppErrorCode, AppError['status']> = {
  UNAUTHENTICATED: 401,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 422,
  CONFLICT: 409,
  INTERNAL: 500,
  COMMISSION_SPLIT_INVALID: 422,
  OWNERSHIP_NOT_VERIFIED: 422,
  IDENTITY_NOT_VERIFIED: 422,
  LEAD_VELOCITY_EXCEEDED: 429,
  LISTING_NOT_ACTIVE: 409,
  TRANSACTION_EXISTS: 409,
  PAYOUT_SELF_APPROVAL: 403,
  BROKER_COMPLIANCE_BLOCKED: 403,
  SUBCITY_MISMATCH: 403,
  BOOST_CAP_REACHED: 409,
  REAUTH_REQUIRED: 403,
  ASSIGNMENT_BLOCKED: 403,
  NO_CITY_ASSIGNMENT: 404,
  RATE_LIMITED: 429,
  VARIANCE_APPROVAL_REQUIRED: 409,
};

export function appError(code: AppErrorCode, message?: string, fields?: Record<string, string>): AppError {
  return {
    code,
    message: message ?? code.toLowerCase().replace(/_/g, ' '),
    status: STATUS_MAP[code],
    ...(fields ? { fields } : {}),
  };
}

export function ok<T>(data: T): ServerActionResult<T> {
  return { data, error: null };
}

export function err(code: AppErrorCode, message?: string): ServerActionResult<never> {
  return { data: null, error: appError(code, message) };
}

/**
 * Server actions across this codebase inconsistently return a plain string or
 * an AppError object for `error`. Rendering that value directly as JSX
 * crashes with "Objects are not valid as a React child" — this normalizes
 * either shape to a displayable string.
 */
export function errorMessage(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return 'An unexpected error occurred';
}

/**
 * The message of whatever a `catch (e: unknown)` caught, for logging or a failure_reason column.
 * Replaces `catch (e: unknown) { ... e.message }` (any-ratchet.test.ts); `fallback` is used when the
 * thrown value carries no message of its own.
 */
export function getErrorMessage(e: unknown, fallback = 'Unknown error'): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
    return (e as { message: string }).message || fallback;
  }
  return fallback;
}

/** `e.message` of a caught value, or `undefined` when it carries none. */
export function maybeErrorMessage(e: unknown): string | undefined {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
    return (e as { message: string }).message;
  }
  return typeof e === 'string' ? e : undefined;
}

function field(e: unknown, key: string): unknown {
  return e && typeof e === 'object' ? (e as Record<string, unknown>)[key] : undefined;
}

/** `e.code` (Prisma `P2002`, pg SQLSTATE, Node errno) of a caught value, if it is a string. */
export function getErrorCode(e: unknown): string | undefined {
  const c = field(e, 'code');
  return typeof c === 'string' ? c : undefined;
}

/** `e.name` of a caught value, if it is a string. */
export function getErrorName(e: unknown): string | undefined {
  const n = field(e, 'name');
  return typeof n === 'string' ? n : undefined;
}

/** `e.stack` of a caught value, if it is a string. */
export function getErrorStack(e: unknown): string | undefined {
  const st = field(e, 'stack');
  return typeof st === 'string' ? st : undefined;
}

/** `e.body.message`: the shape Better Auth's APIError carries. */
export function getErrorBodyMessage(e: unknown): string | undefined {
  const m = field(field(e, 'body'), 'message');
  return typeof m === 'string' ? m : undefined;
}
