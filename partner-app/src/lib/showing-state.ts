/**
 * Showing state in the v2 vocabulary: `requested`, `confirmed`, `in_progress`, `completed`,
 * `cancelled`, `no_show`. The server keeps the legacy `status` in step until Stage 5.3 and
 * returns both; this reads `status_v2` and falls back to the legacy string only for a row the
 * backfill has not reached, folding the two stages that collapsed (`dispatched` / `scheduled`
 * → `confirmed`, `bypassed` → `cancelled`).
 *
 * Dependency-free so it runs under `node --test`.
 */

export type ShowingState = 'requested' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';

export function toShowingState(statusV2: string | null | undefined, legacy?: string | null): ShowingState {
  const raw = statusV2 ?? legacy ?? '';
  switch (raw) {
    case 'requested':
    case 'confirmed':
    case 'in_progress':
    case 'completed':
    case 'cancelled':
    case 'no_show':
      return raw;
    case 'dispatched':
    case 'scheduled':
      return 'confirmed';
    case 'bypassed':
      return 'cancelled';
    default:
      // Unknown or missing: the least committal state, which still offers "Start".
      return 'requested';
  }
}

/** The visit is over — completed, cancelled, or the customer did not come. */
export function isShowingFinished(state: ShowingState): boolean {
  return state === 'completed' || state === 'cancelled' || state === 'no_show';
}

/** The showing can still be started or rescheduled. */
export function isShowingActionable(state: ShowingState): boolean {
  return state === 'requested' || state === 'confirmed';
}

export function showingStateLabel(state: ShowingState): string {
  switch (state) {
    case 'requested':
      return 'Requested';
    case 'confirmed':
      return 'Confirmed';
    case 'in_progress':
      return 'In progress';
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'no_show':
      return 'No-show';
  }
}

/** A completed showing whose outcome was "interested" is where the agreement and the deal begin. */
export function ledToAgreement(state: ShowingState, outcome: string | null | undefined): boolean {
  return state === 'completed' && outcome === 'interested';
}
