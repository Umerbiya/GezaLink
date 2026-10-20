/**
 * The one-call authorization door for the pre-matrix admin modules (Oct-19 plan P2.3 step 2).
 *
 * Replaces the two things those modules each did by hand:
 *
 *     const blocked = await blockedWriteError();  if (blocked) return blocked;
 *     if (!['city_finance', 'super_admin'].includes(actor.role)) return err('FORBIDDEN', ...);
 *
 * with
 *
 *     const auth = await authorizeRole('payout.approve');
 *     if (auth.error) return { data: null, error: auth.error };
 *
 * which asks `PERMISSION_MATRIX` (the one matrix) and, for a `blocked` / `revoked` actor on a
 * write row, refuses with the clearer `ASSIGNMENT_BLOCKED` before anything touches the database
 * (the behaviour `write-guard.ts` introduced as the stop-gap).
 *
 * ROLE-ONLY rows only. The actor is built from the session profile alone, with no scope lookup,
 * so every cell of the row must be a plain grant or a plain denial (`always`, `deny`, `veto`).
 * A row whose cells depend on a city, a sub-city or a relationship needs the scope loaded, and
 * belongs to `resolveActor()` + `assertCan()` instead; calling this with such a row throws, in
 * every environment, so the mistake cannot ship as a silent deny-all or allow-all.
 *
 * Deliberately NOT a `'use server'` module.
 */
import { appError, type ServerActionResult } from '../errors';
import { getMyProfile } from '../profile';
import {
  PERMISSION_MATRIX,
  can,
  forbidden,
  type Action,
  type Actor,
  type ActorRole,
  type AssignmentStatusValue,
} from './permissions';

const ROLE_ONLY_KINDS = new Set(['always', 'deny', 'veto']);

function assertRoleOnly(action: Action): void {
  const def = PERMISSION_MATRIX[action];
  for (const [column, rule] of Object.entries(def.cells)) {
    if (!ROLE_ONLY_KINDS.has(rule.kind)) {
      throw new Error(`authorizeRole('${action}'): cell ${column} is '${rule.kind}', which needs a loaded scope. Use resolveActor() + assertCan().`);
    }
  }
}

export async function authorizeRole(action: Action): Promise<ServerActionResult<Actor>> {
  assertRoleOnly(action);

  const { data: profile } = await getMyProfile();
  if (!profile) return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };

  const status = profile.assignment_status as AssignmentStatusValue;
  const actor: Actor = { id: profile.id, role: profile.role as ActorRole, assignmentStatus: status };

  if (PERMISSION_MATRIX[action].mode === 'write' && (status === 'blocked' || status === 'revoked')) {
    return {
      data: null,
      error: appError(
        'ASSIGNMENT_BLOCKED',
        'Your access is read-only while your assignment is blocked. Contact your administrator.',
      ),
    };
  }
  if (!can(actor, action)) return { data: null, error: forbidden(action) };
  return { data: actor, error: null };
}
