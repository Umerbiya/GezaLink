/**
 * "Blocked = read-only" for the pre-matrix admin modules (finance, listings,
 * users, brokers, geography, boost, payouts, agreement codes, …).
 *
 * The workflow actions in `actions/*` get this from `assertActiveAssignment()`.
 * The older root-level modules authorize by role string after `getMyProfile()`
 * and never checked assignment status, so a blocked City Finance could still
 * verify deals and confirm payouts (`docs/oct_19/audit.md` H1/F5). Each mutating
 * export in those modules now starts with:
 *
 *   const blocked = await blockedWriteError();
 *   if (blocked) return blocked;
 *
 * This is the stop-gap from `docs/oct_19/implementation_plan.md` P2.3 step 1.
 * Step 2 folds these modules into `PERMISSION_MATRIX` + `assertCan`, which
 * enforces the same rule, and this file goes away.
 *
 * Deliberately NOT a `'use server'` module: every export of one of those becomes
 * a client-callable endpoint.
 *
 * Only an explicit `blocked` / `revoked` refuses. A signed-out caller passes
 * through, so each action keeps its own UNAUTHORIZED handling and message.
 * `profiles.assignment_status` is NOT NULL in the database, so the pass-through
 * on an absent value only matters for test doubles of `getMyProfile`.
 */
import { err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

const READ_ONLY_STATUSES = new Set(['blocked', 'revoked']);

export async function blockedWriteError(): Promise<ServerActionResult<never> | null> {
  const { data: actor } = await getMyProfile();
  if (actor && READ_ONLY_STATUSES.has(actor.assignment_status as string)) {
    return err(
      'ASSIGNMENT_BLOCKED',
      'Your access is read-only while your assignment is blocked. Contact your administrator.',
    );
  }
  return null;
}
