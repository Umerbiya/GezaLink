/**
 * Loading an {@link Actor}.
 *
 * `permissions.ts` is deliberately pure: it decides, it never fetches. The v2 actor is three fields, so the
 * loader is one profile read: the id, `profiles.role` and `profiles.status` (the v2 values since the S2.3
 * migration, so nothing is mapped). The v1 scope tables are gone from the decision: the v2 matrix has no
 * geographic scope and no tier.
 */

import { prisma } from '@Gezalink/database';

import { appError, type ServerActionResult } from '../errors';
import { getServerSession } from '../auth';
import { actorFromProfile, type Actor } from './permissions';
import type { Tx } from './tx';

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
    select: { id: true, role: true, status: true, deleted_at: true },
  });
  if (!profile || profile.deleted_at) return null;
  return actorFromProfile(profile);
}

/**
 * The actor of the current request, for a Server Action.
 *
 * Returns `UNAUTHENTICATED` with no session (so the client re-opens the auth
 * modal and replays, per `errors.ts`) and `UNAUTHORIZED` for a session whose
 * profile is gone. `status` is carried through rather than checked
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

/**
 * The actor of the request, read INSIDE `withUser` (S3.1). `authenticated` holds no grant on `profiles`, so
 * `loadActor` cannot run there (`42501`); `current_actor()` is the SECURITY DEFINER reader that returns only the caller's own
 * row (`auth.uid()`, set by `withUser` from the session). `null` when the profile does not exist, same as `loadActor`; a
 * soft-deleted one comes back as a `deleted` actor, which the matrix refuses for every key.
 */
export async function loadSessionActor(tx: Tx): Promise<Actor | null> {
  const rows = await tx.$queryRaw<
    { id: string; role: string; status: string; deleted_at: Date | null }[]
  >`SELECT id, role, status, deleted_at FROM public.current_actor()`;
  const row = rows[0];
  return row ? actorFromProfile(row) : null;
}
