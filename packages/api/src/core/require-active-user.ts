/**
 * The account-status gate for the session-only "member" Server Actions (`public/{favorites,saved-searches,notifications,
 * recently-viewed,member-account}.ts`), dec-13 R2.4 (AUD-011).
 *
 * Those actions key every query on the session user's id, so nothing but the session authorizes them, and a
 * suspended or deleted account used to pass. This reads `id, role, status, deleted_at` for the session user and builds the
 * actor the same way every other door does (`actorFromProfile`: a soft-deleted profile is `deleted`, a value that is not
 * exactly a v2 one fails closed as `deleted`), then applies the spec §1 rule:
 *
 *   - `deleted` (or `deleted_at` set): nothing, whatever `write` says (`account_deleted`).
 *   - `suspended`: reads only; a `write` is refused with `account_suspended`.
 *
 * It returns the actor so the caller can ask the matrix too (`assertCan(actor, 'account.own_data', ...)`).
 *
 * Deliberately NOT a `'use server'` module (a Server Action is callable from the browser).
 */
import { prisma } from '@Gezalink/database';

import { getServerSession } from '../auth';
import { actorFromProfile, type Actor } from './permissions';

export type ActiveUserError = 'UNAUTHENTICATED' | 'UNAUTHORIZED' | 'account_suspended' | 'account_deleted';

export type ActiveUserResult = { ok: true; actor: Actor } | { ok: false; error: ActiveUserError };

export async function requireActiveUser(opts: { write: boolean }): Promise<ActiveUserResult> {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { ok: false, error: 'UNAUTHENTICATED' };

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
    select: { id: true, role: true, status: true, deleted_at: true },
  });
  // A valid session with no profile (mid-registration) has no account to act on.
  if (!profile) return { ok: false, error: 'UNAUTHORIZED' };

  const actor = actorFromProfile(profile);
  if (actor.status === 'deleted') return { ok: false, error: 'account_deleted' };
  if (actor.status === 'suspended' && opts.write) return { ok: false, error: 'account_suspended' };
  return { ok: true, actor };
}
