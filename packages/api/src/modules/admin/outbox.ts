/**
 * `admin` — the parked-jobs console's service (dec-13 R4.1, AUD-012).
 *
 * A `job_outbox` row is parked (`deferred_at` set, never finished) when its handler threw `MAX_ATTEMPTS` times or its lease ran out too
 * often. `job_outbox` is closed to every application role, so the two Admin-only doors of migration `20261222100000_v2_outbox_dead_letters`
 * are the way in: `_outbox_deferred_summary` (the rows, without their payload: it may hold an email address) and `_outbox_replay`
 * (replay or discard, one audit row per job).
 *
 * Authorization is `settings.manage` (Admin only), for the read and the write alike: no new matrix key, as for the flag console.
 *
 * Replay is refused for a kind with no handler (`outbox_kind_unhandled`, raised by the door, which moves nothing): the drain would only
 * release it again. Which kinds have one is `OUTBOX_HANDLED_KINDS`, passed to the door; the registry is `apps/api/src/jobs/handlers.ts`, which this package cannot import, and a test there holds the
 * two equal. A kind the drain parks on purpose (`isDeferredKind`, today `erpnext.*`) has no handler, so it can be discarded and not replayed.
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';

/** The kinds `JOB_HANDLERS` (apps/api) registers. Held equal to it by `apps/api/src/__tests__/jobs-drain.test.ts`. */
export const OUTBOX_HANDLED_KINDS: readonly string[] = [
  'listing_media.analyze',
  'notification.send',
  'listing.review',
  'invoice.render',
  'message.push',
  'account.purge_auth',
];

export type OutboxAction = 'replay' | 'discard';

/** The most ids one call moves (the SQL door's own bound). */
export const OUTBOX_ACTION_MAX_IDS = 100;

export interface ParkedJob {
  /** A bigint in SQL; a string here so it survives JSON and the page's forms. */
  id: string;
  kind: string;
  attempts: number;
  created_at: string;
  parked_at: string;
  /** One line, at most 300 characters. */
  last_error: string | null;
  /** Whether Replay is offered: the kind has a handler. */
  replayable: boolean;
}

export interface ParkedJobs {
  /** Every parked job, not only the rows listed. */
  total: number;
  jobs: ParkedJob[];
}

export async function listParkedJobs(tx: Tx, actor: Actor, input: { limit?: number } = {}): Promise<ParkedJobs> {
  assertCan(actor, 'settings.manage');
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 200), 1), 500);
  const rows = await tx.$queryRaw<
    { id: bigint; kind: string; attempts: number; created_at: Date; deferred_at: Date; last_error: string | null; total: bigint }[]
  >`SELECT * FROM public._outbox_deferred_summary(${limit}::int)`;
  return {
    total: rows.length > 0 ? Number(rows[0].total) : 0,
    jobs: rows.map((r) => ({
      id: String(r.id),
      kind: r.kind,
      attempts: r.attempts,
      created_at: new Date(r.created_at).toISOString(),
      parked_at: new Date(r.deferred_at).toISOString(),
      last_error: r.last_error || null,
      replayable: OUTBOX_HANDLED_KINDS.includes(r.kind),
    })),
  };
}

/**
 * Replay or discard parked jobs. Returns how many it moved; a job that is no longer parked is skipped, not an error. A replay that names
 * a job whose kind has no handler is refused whole (`outbox_kind_unhandled`).
 */
export async function moveParkedJobs(tx: Tx, actor: Actor, input: { ids: readonly string[]; action: OutboxAction }): Promise<{ moved: number }> {
  assertCan(actor, 'settings.manage');
  const { action } = input;
  if (action !== 'replay' && action !== 'discard') throw new DomainError('invalid_input', { detail: 'action' });
  const ids = [...new Set(input.ids)];
  if (ids.length === 0 || ids.length > OUTBOX_ACTION_MAX_IDS || ids.some((id) => !/^[1-9][0-9]{0,17}$/.test(id))) {
    throw new DomainError('invalid_input', { detail: 'ids' });
  }

  const rows = await tx.$queryRaw<{ moved: number }[]>`SELECT public._outbox_replay(${ids}::bigint[], ${action}, ${[...OUTBOX_HANDLED_KINDS]}::text[]) AS moved`;
  return { moved: rows[0]?.moved ?? 0 };
}
