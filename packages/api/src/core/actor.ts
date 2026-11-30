/**
 * Loading an {@link Actor} — the other half of Phase 2.1.
 *
 * `permissions.ts` is deliberately pure: it decides, it never fetches. Something
 * still has to answer "which cities does this intake agent cover, which sub-city
 * is this advisor in, is this broker premium", and every action module from
 * Phase 2.2 onwards needs the same answer. That loader is here rather than in
 * `permissions.ts` (which would stop being pure, and stop being iterable by
 * `permissions.test.ts` without a database) and rather than in each action module
 * (which would be six copies of a scope lookup — the shape of defect §6.12).
 *
 * **Deviation from stage-2.md §2.1's module list**, which names thirteen
 * `domain/*` modules and not this one. Recorded in `runbook.md` §Phase 2.2.
 *
 * ---------------------------------------------------------------------------
 * Where each scope field comes from
 * ---------------------------------------------------------------------------
 * | `Actor` field       | Source                                                     |
 * |---------------------|------------------------------------------------------------|
 * | `cityIds` (intake)  | `intake_city_assignments` — §2.1's `intake_city_assignments` |
 * | `cityIds` (admin)   | `city_admin_profiles.assigned_city_id`                      |
 * | `cityIds` (finance) | `city_finance_profiles.assigned_city_id`                    |
 * | `cityIds` (advisor) | the city of `advisor_profiles.assigned_sub_city_id`         |
 * | `subCityIds`        | `advisor_profiles` / `subcity_admin_profiles.assigned_sub_city_id` |
 * | `isPremiumBroker`   | `local_broker_profiles.tier = 'premium'`                    |
 *
 * An advisor's `cityIds` is their sub-city's city, and that is not incidental: it
 * is what makes D6's **cover advisor** eligibility city-wide
 * (`advisor_owner_or_cover`). Loading it from anything narrower would silently
 * deny every cover assignment.
 *
 * `super_admin` is loaded with no scope at all, because `inRoleScope` short
 * circuits on it. Every other role gets whatever rows exist — an empty list, not
 * `undefined`, so a role with no assignment row is denied by the fail-closed
 * `SCOPE` rule rather than accidentally unscoped.
 */

import { prisma } from '@Gezalink/database';

import { appError, type ServerActionResult } from '../errors';
import { getServerSession } from '../auth';
import type { Actor, ActorRole, AssignmentStatusValue } from './permissions';

/** The subset of the Prisma client `loadActor` needs, so a transaction works too. */
type ActorReader = Pick<
  typeof prisma,
  'profile' | 'intakeCityAssignment' | 'advisorProfile' | 'subCityAdminProfile' | 'cityAdminProfile' | 'cityFinanceProfile' | 'localBrokerProfile'
>;

/**
 * Build the authorization actor for `profileId`, or `null` when there is no
 * profile row (a marketplace user mid-registration; the middleware treats a
 * missing role the same way).
 *
 * Pass `tx` to load inside the transaction that will do the write, so a role or
 * assignment change committed between the decision and the write cannot be
 * missed.
 */
export async function loadActor(profileId: string, tx: ActorReader = prisma): Promise<Actor | null> {
  const profile = await tx.profile.findUnique({
    where: { id: profileId },
    select: { id: true, role: true, assignment_status: true, deleted_at: true, is_owner: true },
  });
  if (!profile || profile.deleted_at) return null;

  const role = profile.role as ActorRole;
  const actor: Actor = {
    id: profile.id,
    role,
    assignmentStatus: profile.assignment_status as AssignmentStatusValue,
    ...(profile.is_owner ? { isOwner: true } : {}),
  };

  // `super_admin` is the only unscoped role (permissions.ts `inRoleScope`), so
  // loading scope for it would be dead weight on every admin page load.
  if (role === 'super_admin') return actor;

  switch (role) {
    case 'intake_agent': {
      const rows = await tx.intakeCityAssignment.findMany({
        where: { profile_id: profile.id },
        select: { city_id: true },
      });
      return { ...actor, cityIds: rows.map((r) => r.city_id) };
    }
    case 'advisor': {
      const row = await tx.advisorProfile.findUnique({
        where: { id: profile.id },
        select: { assigned_sub_city_id: true, assigned_sub_city: { select: { city_id: true } } },
      });
      return {
        ...actor,
        // City-wide, for cover-advisor executor eligibility (D6).
        cityIds: row?.assigned_sub_city?.city_id ? [row.assigned_sub_city.city_id] : [],
        subCityIds: row?.assigned_sub_city_id ? [row.assigned_sub_city_id] : [],
      };
    }
    case 'subcity_admin': {
      const row = await tx.subCityAdminProfile.findUnique({
        where: { id: profile.id },
        select: { assigned_sub_city_id: true, assigned_sub_city: { select: { city_id: true } } },
      });
      return {
        ...actor,
        // A sub-city admin is scoped BY sub-city (`inRoleScope`); the city is
        // loaded anyway because `advisor_owner_or_cover` and the executor rows
        // read `cityId`, and an absent list there would deny rather than widen.
        cityIds: row?.assigned_sub_city?.city_id ? [row.assigned_sub_city.city_id] : [],
        subCityIds: row?.assigned_sub_city_id ? [row.assigned_sub_city_id] : [],
      };
    }
    case 'city_admin': {
      const row = await tx.cityAdminProfile.findUnique({
        where: { id: profile.id },
        select: { assigned_city_id: true },
      });
      return { ...actor, cityIds: row ? [row.assigned_city_id] : [] };
    }
    case 'city_finance': {
      const row = await tx.cityFinanceProfile.findUnique({
        where: { id: profile.id },
        select: { assigned_city_id: true },
      });
      return { ...actor, cityIds: row ? [row.assigned_city_id] : [] };
    }
    case 'local_broker': {
      const row = await tx.localBrokerProfile.findUnique({
        where: { id: profile.id },
        select: { tier: true },
      });
      return { ...actor, isPremiumBroker: row?.tier === 'premium' };
    }
    default:
      // `tenant` — no staff scope. Its grants are the relational `customer`
      // column, which is decided from `ResourceScope.customerProfileId`.
      return actor;
  }
}

/**
 * The actor of the current request, for a Server Action.
 *
 * Returns `UNAUTHENTICATED` with no session (so the client re-opens the auth
 * modal and replays, per `errors.ts`) and `UNAUTHORIZED` for a session whose
 * profile is gone. `assignment_status` is carried through rather than checked
 * here: `can()` applies it (`revoked` blocks everything, `blocked` keeps reads),
 * and a write action that wants the clearer `ASSIGNMENT_BLOCKED` message calls
 * `assertActiveAssignment()` as well.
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
