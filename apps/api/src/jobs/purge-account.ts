/**
 * Job `account.purge_auth` (R3.1, dec-13): remove the login and the bucket images of an account that was deleted.
 *
 * `_delete_my_account` queues it in the transaction that deletes the account, so it exists even if the process died between the commit and the
 * service's own attempt (`completeAccountDeletion`). It is idempotent: the Better Auth rows are `deleteMany`, a missing object is a no-op, so it is
 * harmless when the service already did the work, and a throw (the database is down) releases it for the drain's retry.
 *
 * The payload is `{ profile_id, keys }`. The keys are only ever deleted when they sit under the profile's own `avatars/<id>/` or `agencies/<id>/`
 * (`ownedKeys`), whatever the payload says. Removing the sessions is what closes the account for good; the deny-list entry is the service's.
 */

import { purgeAccount } from '@Gezalink/api/modules/identity';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function purgeAccountJob(payload: Record<string, unknown>): Promise<void> {
  const profileId = payload.profile_id;
  if (typeof profileId !== 'string' || !UUID.test(profileId)) throw new Error('account.purge_auth: payload has no profile_id');
  const keys = Array.isArray(payload.keys) ? payload.keys.filter((k): k is string => typeof k === 'string') : [];
  await purgeAccount(profileId, keys);
}
