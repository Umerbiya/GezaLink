/**
 * The one-call authorization door for the root-level admin and owner modules (Oct-19 plan P2.3 step 2),
 * now asking the v2 matrix (S1.6).
 *
 * Replaces the two things those modules each did by hand:
 *
 *     const blocked = await blockedWriteError();  if (blocked) return blocked;
 *     if (!['city_finance', 'super_admin'].includes(actor.role)) return err('FORBIDDEN', ...);
 *
 * with
 *
 *     const auth = await authorizeFor('settings.manage');
 *     if (auth.error) return { data: null, error: auth.error };
 *
 * The actor is built from the session profile alone (`actorFromProfile`: the v1 role is mapped with
 * `toV2Role()`, the v1 `assignment_status` with `toV2Status()`), so nothing but the profile read touches the
 * database before the decision. A suspended actor on a write key is refused with the clearer
 * `ASSIGNMENT_BLOCKED` (the portal's shape for `account_suspended`).
 *
 * Deliberately NOT a `'use server'` module.
 */
import { appError, type ServerActionResult } from '../errors';
import { getMyProfile } from '../profile';
import { prisma } from '@Gezalink/database';
import {
  actorFromProfile,
  PERMISSION_MATRIX,
  couldActDenialReason,
  can,
  couldAct,
  denialReason,
  forbidden,
  type Action,
  type Actor,
  type ResourceScope,
} from './permissions';

const ROLE_ONLY_KINDS = new Set(['always', 'deny']);

function assertRoleOnly(action: Action): void {
  const def = PERMISSION_MATRIX[action];
  for (const [column, rule] of Object.entries(def.cells)) {
    if (!ROLE_ONLY_KINDS.has(rule.kind)) {
      throw new Error(`authorizeRole('${action}'): cell ${column} is '${rule.kind}', which needs a loaded resource. Use authorizeFor().`);
    }
  }
}

async function sessionActor(): Promise<ServerActionResult<Actor>> {
  const { data: profile } = await getMyProfile();
  if (!profile) return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };
  return { data: actorFromProfile(profile), error: null };
}

/**
 * ROLE-ONLY rows: every cell of the row is a plain grant or a plain denial, so the role alone decides.
 * Calling this with a row whose cells need the resource throws, in every environment, so the mistake cannot
 * ship as a silent deny-all or allow-all.
 */
export async function authorizeRole(action: Action): Promise<ServerActionResult<Actor>> {
  assertRoleOnly(action);
  return authorizeFor(action);
}

/**
 * The door for a row whose cells depend on the RESOURCE: the caller passes the facts (`listingOwnerId`,
 * `ownerId`, `participantIds`, …). A fact the row needs but the caller omitted denies (the matrix is
 * fail-closed).
 */
export async function authorizeFor(action: Action, resource: ResourceScope = {}): Promise<ServerActionResult<Actor>> {
  const session = await sessionActor();
  if (session.error) return session;
  const actor = session.data;
  if (!can(actor, action, resource)) {
    return { data: null, error: forbidden(action, undefined, denialReason(actor, action, resource)) };
  }
  return { data: actor, error: null };
}

/**
 * The resource-free pre-flight (`couldAct`) as an authorization door, for an action on a set of rows (a
 * list, a queue) or on a row the module narrows itself. The role capability is checked here; the module
 * keeps whatever per-row narrowing it already did.
 */
export async function authorizeCould(action: Action): Promise<ServerActionResult<Actor>> {
  const session = await sessionActor();
  if (session.error) return session;
  const actor = session.data;
  if (!couldAct(actor, action)) {
    return { data: null, error: forbidden(action, undefined, couldActDenialReason(actor, action)) };
  }
  return { data: actor, error: null };
}

/**
 * The listing's lister for the "own listing" cells: the actor when they are the owner or the assigned broker
 * (v1 data has both columns until Stage 2 folds them into one lister), otherwise the listing's usual
 * responder (`coalesce(local_broker_id, owner_id)`), so a stranger never matches.
 */
export function listingResponderFor(
  actorId: string,
  listing: { owner_id: string | null; local_broker_id: string | null } | null | undefined,
): string | null {
  if (!listing) return null;
  if (listing.owner_id === actorId || listing.local_broker_id === actorId) return actorId;
  return listing.local_broker_id ?? listing.owner_id;
}

/**
 * Authorizes a listing mutation through the matrix. The listing's lister is read here so every caller asks
 * the same question. A missing listing authorizes as "nobody's", so only the role cells can grant, and the
 * caller's own NOT_FOUND handling still runs for them.
 */
export async function authorizeListing(action: Action, listingId: string): Promise<ServerActionResult<Actor>> {
  const session = await sessionActor();
  if (session.error) return session;
  const row = await prisma.listing.findUnique({
    where: { id: listingId },
    select: { owner_id: true, local_broker_id: true },
  });
  return authorizeFor(action, { listingOwnerId: listingResponderFor(session.data.id, row) });
}
