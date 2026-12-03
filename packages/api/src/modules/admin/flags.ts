/**
 * `admin` — feature flags (v2 S0.2).
 *
 * `feature_flags` is a small, global, rarely-written table, so it is read whole and cached in-process for
 * {@link FLAG_CACHE_TTL_MS}. Evaluation (is this flag on *for this caller*) happens here in TypeScript, never
 * in SQL, so the answer cannot depend on the database role the read ran under.
 *
 * ---------------------------------------------------------------------------
 * Audience semantics
 * ---------------------------------------------------------------------------
 * - `enabled = false` is off for everyone, whatever the audience says.
 * - `audience = {}` is on for everyone, guests included.
 * - Otherwise the flag is on for an actor who matches **any** key that is present (they are OR-ed, so a rollout
 *   can be "staff + these beta testers + 10% of everyone else"):
 *     `roles`        the actor's role is listed
 *     `profile_ids`  the actor's profile id is listed
 *     `percent`      `fnv1a("<flag key>:<profile id>") % 100 < percent`. Salted with the key, so two flags at
 *                    10% do not pick the same 10% of people; stable, so a person does not flicker in and out.
 * - A restricted audience never matches a guest (`actor` null or absent): there is no identity to match.
 * - A malformed audience, or an unknown flag, is **off**. A typo must narrow a flag, never widen it.
 *
 * ---------------------------------------------------------------------------
 * Cache
 * ---------------------------------------------------------------------------
 * One process-wide snapshot, refreshed at most once per 30 s (concurrent callers share one in-flight read).
 * apps/api and the portal each hold their own, so a toggle is visible everywhere within ~30 s. If a refresh
 * fails, the last good snapshot keeps serving (stale beats an outage); with no snapshot at all every flag reads
 * as off and the next call retries. A failure is never cached.
 *
 * Pass the caller's `tx` when you have one: the refresh then reuses that connection instead of opening a second
 * one while the first is held (which can deadlock a one-connection pool).
 */

import { featureFlagAudienceSchema } from '@Gezalink/core-sdk';

import type { Tx } from '../../core/tx';
import { logger } from '../../logger';
import { withUser } from '../../rpc-core';

export const FLAG_CACHE_TTL_MS = 30_000;

/** What audience evaluation needs of a caller. `Actor` satisfies it; the mobile path only has these two fields. */
export type FlagActor = { id: string; role?: string | null };

export type FlagRow = { key: string; enabled: boolean; audience: unknown };

type Snapshot = { at: number; flags: Map<string, FlagRow> };

let snapshot: Snapshot | null = null;
let inflight: Promise<Map<string, FlagRow>> | null = null;

/** FNV-1a, 32-bit. Not cryptographic and does not need to be: it only has to be stable and well spread. */
export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The 0–99 bucket a profile falls in for a flag. */
export function percentBucket(flagKey: string, profileId: string): number {
  return fnv1a(`${flagKey}:${profileId}`) % 100;
}

/**
 * Is `actor` inside `audience`? Pure: no clock, no I/O. `enabled` is the caller's concern.
 */
export function matchesAudience(flagKey: string, audience: unknown, actor?: FlagActor | null): boolean {
  const parsed = featureFlagAudienceSchema.safeParse(audience ?? {});
  if (!parsed.success) return false;

  const { roles, profile_ids, percent } = parsed.data;
  if (roles === undefined && profile_ids === undefined && percent === undefined) return true;
  if (!actor) return false;

  if (roles && actor.role && roles.includes(actor.role)) return true;
  if (profile_ids?.includes(actor.id)) return true;
  if (percent !== undefined && percentBucket(flagKey, actor.id) < percent) return true;
  return false;
}

/** Is one flag row on for `actor`? */
export function evaluateFlag(row: FlagRow | undefined, actor?: FlagActor | null): boolean {
  if (!row?.enabled) return false;
  return matchesAudience(row.key, row.audience, actor);
}

async function readFlags(tx?: Tx): Promise<FlagRow[]> {
  const read = async (t: Tx) => {
    const rows = await t.$queryRaw<{ data: FlagRow[] | null }[]>`SELECT public.list_feature_flags() AS data`;
    return rows[0]?.data ?? [];
  };
  // `list_feature_flags()` is SECURITY DEFINER and global, so a guest session (`anon`) reads the same rows.
  return tx ? read(tx) : withUser(null, read);
}

async function loadFlags(tx?: Tx): Promise<Map<string, FlagRow>> {
  if (snapshot && Date.now() - snapshot.at < FLAG_CACHE_TTL_MS) return snapshot.flags;

  inflight ??= readFlags(tx)
    .then((rows) => {
      const flags = new Map(rows.map((row) => [row.key, row]));
      snapshot = { at: Date.now(), flags };
      return flags;
    })
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'feature flag refresh failed');
      return snapshot?.flags ?? new Map<string, FlagRow>();
    })
    .finally(() => {
      inflight = null;
    });

  return inflight;
}

/** Drop the cached snapshot. For tests, and for the admin console to call after a toggle (S6.1). */
export function resetFlagCache(): void {
  snapshot = null;
  inflight = null;
}

/**
 * Is `key` on for `actor`? `actor` is `null`/absent for a guest.
 */
export async function isEnabled(key: string, actor?: FlagActor | null, tx?: Tx): Promise<boolean> {
  // permissions: n/a — a flag's state is not a protected resource; the audience is the access rule.
  const flags = await loadFlags(tx);
  return evaluateFlag(flags.get(key), actor);
}

/** Every flag, evaluated for `actor`: `{ v2_moderation: false, … }`. */
export async function evaluateFlags(actor?: FlagActor | null, tx?: Tx): Promise<Record<string, boolean>> {
  // permissions: n/a — same as isEnabled.
  const flags = await loadFlags(tx);
  const out: Record<string, boolean> = {};
  for (const [key, row] of flags) out[key] = evaluateFlag(row, actor);
  return out;
}

/** The signed-in caller as the flag evaluator sees them, or `null` for a guest. Reads through `current_profile_role()`. */
export async function flagActorFor(tx: Tx, identityId: string | null | undefined): Promise<FlagActor | null> {
  // permissions: n/a — resolves the caller's own role from their own session.
  if (!identityId) return null;
  const rows = await tx.$queryRaw<{ role: string | null }[]>`SELECT public.current_profile_role() AS role`;
  return { id: identityId, role: rows[0]?.role ?? null };
}

/**
 * Whether listing posts are charged: `system_configuration.billing_enforce` (S4.3, spec monetization §6), false through the free
 * launch window (decision D19) until Stage 7 switches it on. `GET /v1/config` carries it to the mobile app. Read through `_cfg`, which
 * a guest may call, so it needs no actor. A read that fails answers false and is logged: this is display state for the app (the
 * entitlement gate itself reads the same row inside its own transaction), and the config route must not fail with it.
 */
export async function isBillingEnforced(tx?: Tx): Promise<boolean> {
  // permissions: n/a — operating constant, not a resource.
  const read = async (t: Tx) => {
    const rows = await t.$queryRaw<{ v: string }[]>`SELECT public._cfg('billing_enforce')::text AS v`;
    return Number(rows[0]?.v ?? 0) !== 0;
  };
  try {
    return tx ? await read(tx) : await withUser(null, read);
  } catch (error) {
    logger.warn({ err: error }, 'billing_enforce read failed');
    return false;
  }
}
