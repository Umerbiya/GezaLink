/**
 * R3.1: the `account.purge_auth` job. It is the fallback for the step after the commit, so it must refuse a payload it cannot trust, hand the
 * account's own keys to `purgeAccount` (which drops any key that is not under the profile's `avatars/` or `agencies/`), and throw when the login
 * could not be removed, so the drain retries it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const purgeAccount = vi.fn();
vi.mock('@Gezalink/api/modules/identity', () => ({ purgeAccount: (...a: unknown[]) => purgeAccount(...a) }));

import { JOB_HANDLERS } from '../jobs/handlers.ts';
import { purgeAccountJob } from '../jobs/purge-account.ts';

const ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  purgeAccount.mockReset();
  purgeAccount.mockResolvedValue({ auth_purged: true });
});

describe('the account.purge_auth job', () => {
  it('is registered', () => {
    expect(JOB_HANDLERS['account.purge_auth']).toBe(purgeAccountJob);
  });

  it('purges the profile with the keys of its payload', async () => {
    await purgeAccountJob({ profile_id: ID, keys: [`avatars/${ID}/a.webp`, 7, null] });
    expect(purgeAccount).toHaveBeenCalledWith(ID, [`avatars/${ID}/a.webp`]);
  });

  it('copes with a payload that has no keys', async () => {
    await purgeAccountJob({ profile_id: ID });
    expect(purgeAccount).toHaveBeenCalledWith(ID, []);
  });

  it.each([{}, { profile_id: '' }, { profile_id: 'not-a-uuid' }, { profile_id: 42 }])('refuses a payload with no usable profile_id (%j)', async (payload) => {
    await expect(purgeAccountJob(payload as Record<string, unknown>)).rejects.toThrow(/profile_id/);
    expect(purgeAccount).not.toHaveBeenCalled();
  });

  it('throws when the login could not be removed, so the drain retries', async () => {
    purgeAccount.mockRejectedValue(new Error('db down'));
    await expect(purgeAccountJob({ profile_id: ID, keys: [] })).rejects.toThrow('db down');
  });
});
