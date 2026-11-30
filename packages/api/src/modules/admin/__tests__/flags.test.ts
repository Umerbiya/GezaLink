import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Tx } from '../../../core/tx';
import {
  evaluateFlag,
  evaluateFlags,
  FLAG_CACHE_TTL_MS,
  flagActorFor,
  isBillingEnforced,
  isEnabled,
  matchesAudience,
  percentBucket,
  resetFlagCache,
  type FlagRow,
} from '../flags';

vi.mock('../../../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const KEY = 'v2_moderation';
const ALICE = { id: '11111111-1111-4111-8111-111111111111', role: 'tenant' };
const ADMIN = { id: '22222222-2222-4222-8222-222222222222', role: 'super_admin' };

/** A `Tx` whose `list_feature_flags()` yields `rows`; the fn is a spy so cache hits are countable. */
function txWith(rows: FlagRow[]) {
  const $queryRaw = vi.fn(async () => [{ data: rows }]);
  return { tx: { $queryRaw } as unknown as Tx, $queryRaw };
}

beforeEach(() => {
  resetFlagCache();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('audience evaluation', () => {
  it('an empty audience is everyone, guests included', () => {
    expect(matchesAudience(KEY, {}, null)).toBe(true);
    expect(matchesAudience(KEY, {}, ALICE)).toBe(true);
    expect(matchesAudience(KEY, null, undefined)).toBe(true);
  });

  it('roles: matches the actor role, not another one', () => {
    expect(matchesAudience(KEY, { roles: ['super_admin'] }, ADMIN)).toBe(true);
    expect(matchesAudience(KEY, { roles: ['super_admin'] }, ALICE)).toBe(false);
  });

  it('profile_ids: matches the listed profile only', () => {
    expect(matchesAudience(KEY, { profile_ids: [ALICE.id] }, ALICE)).toBe(true);
    expect(matchesAudience(KEY, { profile_ids: [ALICE.id] }, ADMIN)).toBe(false);
  });

  it('a restricted audience never matches a guest', () => {
    expect(matchesAudience(KEY, { roles: ['tenant'] }, null)).toBe(false);
    expect(matchesAudience(KEY, { profile_ids: [ALICE.id] }, undefined)).toBe(false);
    expect(matchesAudience(KEY, { percent: 100 }, null)).toBe(false);
  });

  it('percent 0 is nobody and 100 is every signed-in profile', () => {
    expect(matchesAudience(KEY, { percent: 0 }, ALICE)).toBe(false);
    expect(matchesAudience(KEY, { percent: 100 }, ALICE)).toBe(true);
  });

  it('percent is stable per profile and salted per flag', () => {
    expect(percentBucket(KEY, ALICE.id)).toBe(percentBucket(KEY, ALICE.id));
    const buckets = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map((k) => percentBucket(k, ALICE.id)));
    expect(buckets.size).toBeGreaterThan(1);
  });

  it('percent rollout lands near the target over many profiles', () => {
    let on = 0;
    const n = 5000;
    for (let i = 0; i < n; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      if (matchesAudience(KEY, { percent: 25 }, { id })) on++;
    }
    expect(on / n).toBeGreaterThan(0.22);
    expect(on / n).toBeLessThan(0.28);
  });

  it('a larger percent is a superset of a smaller one', () => {
    for (let i = 0; i < 500; i++) {
      const actor = { id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` };
      if (matchesAudience(KEY, { percent: 10 }, actor)) expect(matchesAudience(KEY, { percent: 40 }, actor)).toBe(true);
    }
  });

  it('present keys are OR-ed', () => {
    const audience = { roles: ['super_admin'], profile_ids: [ALICE.id], percent: 0 };
    expect(matchesAudience(KEY, audience, ADMIN)).toBe(true); // by role
    expect(matchesAudience(KEY, audience, ALICE)).toBe(true); // by profile id
    expect(matchesAudience(KEY, audience, { id: '33333333-3333-4333-8333-333333333333', role: 'tenant' })).toBe(false);
  });

  it.each([
    ['an unknown key', { role: ['super_admin'] }],
    ['a percent above 100', { percent: 101 }],
    ['a fractional percent', { percent: 12.5 }],
    ['an empty roles list', { roles: [] }],
    ['a non-uuid profile id', { profile_ids: ['not-a-uuid'] }],
    ['a non-object audience', 'everyone'],
  ])('fails closed on %s', (_name, audience) => {
    expect(matchesAudience(KEY, audience, ADMIN)).toBe(false);
    expect(matchesAudience(KEY, audience, null)).toBe(false);
  });
});

describe('evaluateFlag', () => {
  it('a disabled flag is off whatever the audience', () => {
    expect(evaluateFlag({ key: KEY, enabled: false, audience: {} }, ADMIN)).toBe(false);
    expect(evaluateFlag({ key: KEY, enabled: false, audience: { roles: ['super_admin'] } }, ADMIN)).toBe(false);
  });

  it('an unknown flag is off', () => {
    expect(evaluateFlag(undefined, ADMIN)).toBe(false);
  });

  it('an enabled flag is on inside its audience and off outside it', () => {
    const row = { key: KEY, enabled: true, audience: { roles: ['super_admin'] } };
    expect(evaluateFlag(row, ADMIN)).toBe(true);
    expect(evaluateFlag(row, ALICE)).toBe(false);
  });
});

describe('isEnabled / evaluateFlags (cache)', () => {
  const rows: FlagRow[] = [
    { key: 'v2_moderation', enabled: true, audience: {} },
    { key: 'v2_billing', enabled: true, audience: { roles: ['super_admin'] } },
    { key: 'v2_boosts', enabled: false, audience: {} },
  ];

  it('reads the table once and serves the next calls from the cache', async () => {
    const { tx, $queryRaw } = txWith(rows);

    await expect(isEnabled('v2_moderation', null, tx)).resolves.toBe(true);
    await expect(isEnabled('v2_boosts', null, tx)).resolves.toBe(false);
    await expect(isEnabled('v2_billing', ADMIN, tx)).resolves.toBe(true);
    await evaluateFlags(null, tx);

    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('refreshes once the 30 s TTL has passed, and not before', async () => {
    const { tx, $queryRaw } = txWith(rows);
    await isEnabled('v2_moderation', null, tx);

    vi.advanceTimersByTime(FLAG_CACHE_TTL_MS - 1);
    await isEnabled('v2_moderation', null, tx);
    expect($queryRaw).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await isEnabled('v2_moderation', null, tx);
    expect($queryRaw).toHaveBeenCalledTimes(2);
  });

  it('picks up a toggle after the TTL', async () => {
    const live: FlagRow[] = [{ key: 'v2_moderation', enabled: false, audience: {} }];
    const $queryRaw = vi.fn(async () => [{ data: live }]);
    const tx = { $queryRaw } as unknown as Tx;

    await expect(isEnabled('v2_moderation', null, tx)).resolves.toBe(false);
    live[0] = { key: 'v2_moderation', enabled: true, audience: {} };
    await expect(isEnabled('v2_moderation', null, tx)).resolves.toBe(false); // still cached
    vi.advanceTimersByTime(FLAG_CACHE_TTL_MS);
    await expect(isEnabled('v2_moderation', null, tx)).resolves.toBe(true);
  });

  it('concurrent callers share one read', async () => {
    const { tx, $queryRaw } = txWith(rows);
    await Promise.all([isEnabled('v2_moderation', null, tx), isEnabled('v2_billing', ADMIN, tx), evaluateFlags(ALICE, tx)]);
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('evaluates every flag for the caller', async () => {
    const { tx } = txWith(rows);
    await expect(evaluateFlags(ADMIN, tx)).resolves.toEqual({ v2_moderation: true, v2_billing: true, v2_boosts: false });
    await expect(evaluateFlags(null, tx)).resolves.toEqual({ v2_moderation: true, v2_billing: false, v2_boosts: false });
  });

  it('an unknown key is off', async () => {
    const { tx } = txWith(rows);
    await expect(isEnabled('v2_does_not_exist', ADMIN, tx)).resolves.toBe(false);
  });

  it('serves the last snapshot when a refresh fails', async () => {
    const $queryRaw = vi.fn().mockResolvedValueOnce([{ data: rows }]).mockRejectedValue(new Error('db down'));
    const tx = { $queryRaw } as unknown as Tx;

    await expect(isEnabled('v2_moderation', null, tx)).resolves.toBe(true);
    vi.advanceTimersByTime(FLAG_CACHE_TTL_MS);
    await expect(isEnabled('v2_moderation', null, tx)).resolves.toBe(true);
    expect($queryRaw).toHaveBeenCalledTimes(2);
  });

  it('fails closed with no snapshot, and retries on the next call instead of caching the failure', async () => {
    const $queryRaw = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue([{ data: rows }]);
    const tx = { $queryRaw } as unknown as Tx;

    await expect(isEnabled('v2_moderation', null, tx)).resolves.toBe(false);
    await expect(isEnabled('v2_moderation', null, tx)).resolves.toBe(true);
    expect($queryRaw).toHaveBeenCalledTimes(2);
  });

  it('treats a null function result as no flags', async () => {
    const $queryRaw = vi.fn(async () => [{ data: null }]);
    await expect(evaluateFlags(null, { $queryRaw } as unknown as Tx)).resolves.toEqual({});
  });
});

describe('flagActorFor / isBillingEnforced', () => {
  it('a guest has no actor and costs no query', async () => {
    const $queryRaw = vi.fn();
    await expect(flagActorFor({ $queryRaw } as unknown as Tx, null)).resolves.toBeNull();
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it('a signed-in caller carries the role the database reports', async () => {
    const $queryRaw = vi.fn(async () => [{ role: 'advisor' }]);
    await expect(flagActorFor({ $queryRaw } as unknown as Tx, ALICE.id)).resolves.toEqual({ id: ALICE.id, role: 'advisor' });
  });

  it('a signed-in caller with no profile still gets an id, with no role', async () => {
    const $queryRaw = vi.fn(async () => [{ role: null }]);
    await expect(flagActorFor({ $queryRaw } as unknown as Tx, ALICE.id)).resolves.toEqual({ id: ALICE.id, role: null });
  });

  it('billing is not enforced before Stage 4', async () => {
    await expect(isBillingEnforced()).resolves.toBe(false);
  });
});
