/**
 * `identity` — making a committed status or role change visible to the portal's gates (S6.2).
 *
 * The database is the source of truth and the action layer re-reads it on every write; what this does is close the window of the
 * middleware's signed session cache (five minutes) for the cases where five minutes is too long (migration plan §2.6, `auth/revocation.ts`):
 *
 *   - a suspended or removed account, and a staff member whose role was REVOKED, go on the deny-list, so `/admin/*` closes on their next
 *     request. A removed account also loses its sessions.
 *   - a reinstated account, or a person granted a staff role, comes off the deny-list (a stale entry would lock out a person who was just
 *     given access back).
 *   - the person's live sessions are re-stamped with the role and status they hold now.
 *
 * It runs AFTER the transaction and never fails the change: it returns `propagated: false` when the deny-list or the stamp could not be
 * written (Redis down), so the screen can say the console may keep the person for up to one cache window. A plain module, not a Server
 * Action: it takes any profile id.
 */

import { revokeAllSessions, syncSessionClaims } from '@Gezalink/auth/admin';
import { clearRevoked, markRevoked } from '@Gezalink/auth/revocation';

import { logger } from '../../logger';

export type AccessChange =
  | { kind: 'status'; status: 'active' | 'suspended' | 'deleted' }
  | { kind: 'role'; role: string; previous: string | null };

export async function propagateAccess(profileId: string, change: AccessChange): Promise<{ propagated: boolean }> {
  try {
    if (change.kind === 'status') {
      if (change.status === 'active') {
        await clearRevoked(profileId);
        await syncSessionClaims(profileId);
      } else {
        await markRevoked(profileId);
        if (change.status === 'deleted') await revokeAllSessions(profileId);
        else await syncSessionClaims(profileId);
      }
    } else if (change.role === 'user') {
      // a staff role revoked: the console closes now, the person keeps their account and their sessions
      await markRevoked(profileId);
      await syncSessionClaims(profileId);
    } else {
      // granted or changed to another staff role: clear any entry an earlier revocation left, then re-stamp
      await clearRevoked(profileId);
      await syncSessionClaims(profileId);
    }
    return { propagated: true };
  } catch (e) {
    logger.error(
      { err: e, profileId, change },
      '[identity.access] the change is committed, but the deny-list or the session stamp was not written; the console may keep the person for one cache window',
    );
    return { propagated: false };
  }
}
