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
import { prisma } from '@Gezalink/database';
import { loadActor } from './actor';
import {
  type ResourceScope,
  PERMISSION_MATRIX,
  can,
  couldAct,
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

/** Kinds `authorizeFor` can decide from the session profile alone (no scope tables to read). */
const PROFILE_ONLY_KINDS = new Set([
  'always', 'deny', 'veto', 'property_side', 'property_side_lister', 'customer_self', 'designated_closer',
]);

/**
 * `authorizeRole`, but for a row whose cells depend on the RESOURCE: the caller passes the facts
 * (`listingResponderId` for the listing rows, `customerProfileId` for the "own profile" cells,
 * `cityId` for a city-scoped cell). When a cell needs the actor's own assignment scope (`scope`
 * and friends) the actor is loaded with `loadActor`; otherwise the session profile is enough
 * and nothing touches the database before the decision (blocked actors are refused first).
 * A fact the row needs but the caller omitted denies (the matrix is fail-closed).
 */
export async function authorizeFor(action: Action, resource: ResourceScope = {}): Promise<ServerActionResult<Actor>> {
  const { data: profile } = await getMyProfile();
  if (!profile) return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };

  const status = profile.assignment_status as AssignmentStatusValue;
  const def = PERMISSION_MATRIX[action];
  if (def.mode === 'write' && (status === 'blocked' || status === 'revoked')) {
    return {
      data: null,
      error: appError(
        'ASSIGNMENT_BLOCKED',
        'Your access is read-only while your assignment is blocked. Contact your administrator.',
      ),
    };
  }

  let actor: Actor | null = { id: profile.id, role: profile.role as ActorRole, assignmentStatus: status };
  if (Object.values(def.cells).some((rule) => !PROFILE_ONLY_KINDS.has(rule.kind))) {
    actor = await loadActor(profile.id);
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Profile not found.') };
  }
  if (!can(actor, action, resource)) return { data: null, error: forbidden(action) };
  return { data: actor, error: null };
}

/**
 * The resource-free pre-flight (`couldAct`) as an authorization door, for an action on a row
 * the matrix scopes (`scope` cells) but whose module has never filtered by jurisdiction. The
 * role capability is checked here; the module keeps whatever per-row narrowing it already did.
 */
export async function authorizeCould(action: Action): Promise<ServerActionResult<Actor>> {
  const { data: profile } = await getMyProfile();
  if (!profile) return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };

  const status = profile.assignment_status as AssignmentStatusValue;
  if (PERMISSION_MATRIX[action].mode === 'write' && (status === 'blocked' || status === 'revoked')) {
    return {
      data: null,
      error: appError(
        'ASSIGNMENT_BLOCKED',
        'Your access is read-only while your assignment is blocked. Contact your administrator.',
      ),
    };
  }
  let actor: Actor | null = { id: profile.id, role: profile.role as ActorRole, assignmentStatus: status };
  // A broker's capability depends on their tier (only a premium broker executes or closes), which
  // is a table read; every other role is decided from the session profile alone.
  if (actor.role === 'local_broker') {
    actor = await loadActor(profile.id);
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Profile not found.') };
  }
  if (!couldAct(actor, action)) return { data: null, error: forbidden(action) };
  return { data: actor, error: null };
}

/**
 * Authorizes a listing mutation through the matrix. `owner_id` is the responder the listing rows'
 * "own listing" cells compare against; it is read here so every caller asks the same question.
 * A missing listing authorizes as "nobody's", so only the role cells can grant, and the caller's
 * own NOT_FOUND handling still runs for them.
 */
export async function authorizeListing(action: Action, listingId: string): Promise<ServerActionResult<Actor>> {
  const row = await prisma.listing.findUnique({ where: { id: listingId }, select: { owner_id: true } });
  return authorizeFor(action, { listingResponderId: row?.owner_id ?? null });
}

/**
 * The listing's responder for the "owner or broker of the listing" cells: the actor when they are
 * either the owner or the assigned broker, otherwise the listing's usual responder
 * (`coalesce(local_broker_id, owner_id)`), so a stranger never matches.
 */
export function listingResponderFor(
  actorId: string,
  listing: { owner_id: string | null; local_broker_id: string | null } | null | undefined,
): string | null {
  if (!listing) return null;
  if (listing.owner_id === actorId || listing.local_broker_id === actorId) return actorId;
  return listing.local_broker_id ?? listing.owner_id;
}
