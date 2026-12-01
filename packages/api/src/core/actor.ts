/**
 * Loading an {@link Actor}.
 *
 * `permissions.ts` is deliberately pure: it decides, it never fetches. The v2 actor is three fields, so the
 * loader is one profile read: the id, the role mapped to v2 by `toV2Role()` (decision R8) and the status
 * mapped by `toV2Status()`. The v1 scope tables (`intake_city_assignments`, the per-role profile tables, the
 * broker tier) are gone from the decision: the v2 matrix has no geographic scope and no tier.
 *
 * The mapping is at read time, so it works before the Stage 2 enum migration and keeps working after it.
 */

import { prisma } from '@Gezalink/database';

import { appError, type ServerActionResult } from '../errors';
import { getServerSession } from '../auth';
import { actorFromProfile, type Actor } from './permissions';

/** The subset of the Prisma client `loadActor` needs, so a transaction works too. */
type ActorReader = Pick<typeof prisma, 'profile'>;

/**
 * Build the authorization actor for `profileId`, or `null` when there is no profile row (a user
 * mid-registration; the middleware treats a missing role the same way) or the profile is soft-deleted.
 *
 * Pass `tx` to load inside the transaction that will do the write, so a role or status change committed
 * between the decision and the write cannot be missed.
 */
export async function loadActor(profileId: string, tx: ActorReader = prisma): Promise<Actor | null> {
  const profile = await tx.profile.findUnique({
    where: { id: profileId },
    select: { id: true, role: true, assignment_status: true, deleted_at: true },
  });
  if (!profile || profile.deleted_at) return null;
  return actorFromProfile(profile);
}

/**
 * The actor of the current request, for a Server Action.
 *
 * Returns `UNAUTHENTICATED` with no session (so the client re-opens the auth
 * modal and replays, per `errors.ts`) and `UNAUTHORIZED` for a session whose
 * profile is gone. `assignment_status` is carried through rather than checked
 * here: `can()` applies it (`deleted` blocks everything, `suspended` keeps reads).
 */
export async function resolveActor(): Promise<ServerActionResult<Actor>> {
  const {
    data: { user },
    error,
  } = await getServerSession();
  if (error || !user) {
    return { data: null, error: appError('UNAUTHENTICATED', 'You are not signed in.') };
  }
  const actor = await loadActor(user.id);
  if (!actor) {
    return { data: null, error: appError('UNAUTHORIZED', 'Profile not found.') };
  }
  return { data: actor, error: null };
}
