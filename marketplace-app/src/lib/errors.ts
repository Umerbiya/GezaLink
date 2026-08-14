/**
 * Central error taxonomy for the app's branded error screens (see
 * `src/components/errors/`). Every data-fetch catch site should run its caught
 * error through `classifyError` instead of collapsing it to a bare boolean —
 * that's what let `favorites`/`saved-searches`/`notifications` silently swallow
 * failures before this module existed, and let `listings`/`appointments` show
 * only a generic "couldn't load" regardless of the actual cause.
 */

export type AppErrorKind =
  | 'no-internet'
  | 'server-unavailable'
  | 'timeout'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'maintenance'
  | 'unexpected';

/** Kinds where retrying the same request again is expected to eventually work. */
const RETRYABLE_KINDS: ReadonlySet<AppErrorKind> = new Set([
  'no-internet',
  'server-unavailable',
  'timeout',
  'maintenance',
  'unexpected',
]);

export function isRetryableKind(kind: AppErrorKind): boolean {
  return RETRYABLE_KINDS.has(kind);
}

/**
 * Throw this when a call site already knows the precise failure kind (e.g. a
 * backend maintenance sentinel, or a repo that wants to force `not-found`)
 * instead of leaving it to `classifyError`'s heuristics.
 */
export class AppError extends Error {
  readonly kind: AppErrorKind;
  readonly cause?: unknown;

  constructor(kind: AppErrorKind, message?: string, cause?: unknown) {
    super(message ?? kind);
    this.name = 'AppError';
    this.kind = kind;
    this.cause = cause;
  }
}

/** Sentinel RPC/RAISE-message strings already in use across the repo layer
 * (`owner-listings-repo.ts`, `boost-repo.ts`, `contact.ts`, …) that map cleanly
 * onto our taxonomy. Kept narrow — validation messages (`invalid_price`, …) are
 * intentionally left alone since those are inline form feedback, not a full
 * error-kind screen. */
const KNOWN_MESSAGE_KINDS: Record<string, AppErrorKind> = {
  unauthenticated: 'unauthorized',
  not_an_owner: 'forbidden',
  broker_not_allowed: 'forbidden',
  forbidden: 'forbidden',
  not_found: 'not-found',
  listing_not_found: 'not-found',
};

function hasStringProp<K extends string>(v: unknown, key: K): v is Record<K, string> {
  return typeof v === 'object' && v !== null && key in v && typeof (v as Record<K, unknown>)[key] === 'string';
}

function hasNumberProp<K extends string>(v: unknown, key: K): v is Record<K, number> {
  return typeof v === 'object' && v !== null && key in v && typeof (v as Record<K, unknown>)[key] === 'number';
}

function statusToKind(status: number): AppErrorKind | null {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  if (status >= 500 && status < 600) return 'server-unavailable';
  return null;
}

/**
 * Classifies any caught error into an `AppErrorKind`. `isOnline` should come
 * from `useNetwork()` (see `network-provider.tsx`) — device-level offline
 * always wins over whatever the error object itself claims, since a request
 * that never left the device can't reliably self-report as a 5xx/timeout.
 */
export function classifyError(error: unknown, isOnline: boolean): AppErrorKind {
  if (error instanceof AppError) return error.kind;
  if (!isOnline) return 'no-internet';

  if (error instanceof DOMException && error.name === 'AbortError') return 'timeout';
  if (hasStringProp(error, 'name') && error.name === 'AbortError') return 'timeout';

  // Supabase AuthError / AuthApiError carry a numeric `.status`.
  if (hasNumberProp(error, 'status')) {
    const kind = statusToKind(error.status);
    if (kind) return kind;
  }
  if (hasNumberProp(error, 'statusCode')) {
    const kind = statusToKind(error.statusCode);
    if (kind) return kind;
  }

  // PostgrestError-shaped: { message, details, hint, code }.
  if (hasStringProp(error, 'code')) {
    if (error.code === '42501') return 'forbidden'; // insufficient_privilege (RLS denial)
    if (error.code === 'PGRST116') return 'not-found'; // .single() found no rows
  }

  if (hasStringProp(error, 'message')) {
    const message = error.message;
    if (/maintenance/i.test(message)) return 'maintenance';
    const known = KNOWN_MESSAGE_KINDS[message.trim()];
    if (known) return known;
    // A fetch that failed at the network layer while the OS still reports
    // "online" (DNS failure, connection refused, dead upstream) — not a JS bug,
    // so route it to the same "can't reach the backend" screen as a 5xx rather
    // than the generic unexpected-error catch-all.
    if (/network request failed|failed to fetch/i.test(message)) return 'server-unavailable';
  }

  return 'unexpected';
}
