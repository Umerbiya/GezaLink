/**
 * Client-safe session-drift helpers (NO 'use server') — shared by the tenant
 * server actions and the client components that call them.
 *
 * Public tenant actions return the machine code `UNAUTHENTICATED` when there is
 * no valid session, distinct from `UNAUTHORIZED`/`FORBIDDEN` (a *valid* session
 * that isn't allowed to touch this row). That distinction is what lets the web
 * client recover: an expired/cleared cookie re-opens the auth modal and replays
 * the action, while a genuine permission failure stays an error message.
 *
 * The public surface is inconsistent by design (three envelope shapes predate
 * this module), so the detector accepts all of them:
 *   • `'UNAUTHENTICATED'`                          (showings, tenant-account)
 *   • `{ error: 'UNAUTHENTICATED' }`               (Result<T>)
 *   • `{ code: 'unauthenticated' }`                (offers — raw RPC code)
 *   • `{ error: { code: 'UNAUTHENTICATED' } }`     (ServerActionResult<T>/AppError)
 */

export const UNAUTHENTICATED = 'UNAUTHENTICATED';

const matches = (v: unknown): boolean =>
  typeof v === 'string' && v.trim().toLowerCase() === 'unauthenticated';

/** True when a server-action result signals "no valid session" (session drift). */
export function isUnauthenticated(value: unknown): boolean {
  if (matches(value)) return true;
  if (!value || typeof value !== 'object') return false;

  const { error, code } = value as { error?: unknown; code?: unknown };
  if (matches(code)) return true;
  if (matches(error)) return true;
  if (error && typeof error === 'object' && matches((error as { code?: unknown }).code)) {
    return true;
  }
  return false;
}
