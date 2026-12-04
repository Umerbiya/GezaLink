/**
 * `admin` — the feature-flag console's service (S6.1; replaces the SQL an operator ran by hand since S0.2).
 *
 * `feature_flags` is closed to `authenticated`; the Admin-only doors of migration `20261211100000_v2_admin_console` are the way in:
 * `_flags_admin_list`, `_set_feature_flag` and `_flag_history`. Every real change is audited by the S0.2 trigger (`feature_flag_changed`
 * with the old and new rows, who and when), so this service writes no audit row of its own. A flag cannot be created or deleted here: the
 * keys are the code's vocabulary (`FLAG_KEYS`).
 *
 * Authorization is `feature_flag.manage` (Admin only), for the read and the write alike. Refusals: `invalid_audience`, `flag_not_found`.
 *
 * The evaluator caches for 30 s per process (`flags.ts`), so a toggle is visible to the portal's own process at once (the cache is reset
 * here) and to `apps/api` within that window.
 */

import { featureFlagAudienceSchema } from '@Gezalink/core-sdk';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { resetFlagCache } from './flags';

export type FlagAudienceValue = { roles?: string[]; profile_ids?: string[]; percent?: number };

export interface FlagAdminRow {
  key: string;
  enabled: boolean;
  audience: FlagAudienceValue;
  description: string;
  updated_at: string;
  updated_by_name: string | null;
}

export interface FlagHistoryRow {
  at: string;
  actor_name: string | null;
  old_enabled: boolean | null;
  new_enabled: boolean | null;
  old_audience: FlagAudienceValue | null;
  new_audience: FlagAudienceValue | null;
}

export async function listFlagsAdmin(tx: Tx, actor: Actor): Promise<FlagAdminRow[]> {
  assertCan(actor, 'feature_flag.manage');
  const rows = await tx.$queryRaw<
    { key: string; enabled: boolean; audience: FlagAudienceValue; description: string; updated_at: Date; updated_by_name: string | null }[]
  >`SELECT * FROM public._flags_admin_list()`;
  return rows.map((r) => ({ ...r, updated_at: new Date(r.updated_at).toISOString() }));
}

export async function setFlag(
  tx: Tx,
  actor: Actor,
  input: { key: string; enabled: boolean; audience?: FlagAudienceValue },
): Promise<{ changed: boolean }> {
  assertCan(actor, 'feature_flag.manage');
  const audience = input.audience ?? {};
  // the evaluator reads a malformed audience as OFF for everyone, so a bad one must never be written
  if (!featureFlagAudienceSchema.safeParse(audience).success) throw new DomainError('invalid_audience');
  const rows = await tx.$queryRaw<{ changed: boolean }[]>`
    SELECT public._set_feature_flag(${input.key}, ${input.enabled}, ${JSON.stringify(audience)}::jsonb) AS changed`;
  resetFlagCache();
  return { changed: rows[0]?.changed === true };
}

export async function getFlagHistory(tx: Tx, actor: Actor, input: { key: string; limit?: number }): Promise<FlagHistoryRow[]> {
  assertCan(actor, 'feature_flag.manage');
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 10), 1), 50);
  const rows = await tx.$queryRaw<
    { at: Date; actor_name: string | null; old_enabled: boolean | null; new_enabled: boolean | null; old_audience: FlagAudienceValue | null; new_audience: FlagAudienceValue | null }[]
  >`SELECT * FROM public._flag_history(${input.key}, ${limit}::int)`;
  return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
}
