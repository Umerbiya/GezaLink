/**
 * Showing state: `requested`, `confirmed`, `in_progress`, `completed`, `cancelled`, `no_show`.
 * The server emits exactly these in `status` / `showing_status`. (The duplicate `_v2` keys and
 * the pre-rewrite names were dropped in P1.5; see migration 20261019130000.)
 *
 * Dependency-free so it runs under `node --test`.
 */

export type ShowingState = 'requested' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';

export function toShowingState(status: string | null | undefined): ShowingState {
  const raw = status ?? '';
  switch (raw) {
    case 'requested':
    case 'confirmed':
    case 'in_progress':
    case 'completed':
    case 'cancelled':
    case 'no_show':
      return raw;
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
