/**
 * A press that moved is a drag, not a tap. The feed card's photo pager owns both: a release within the
 * slop of where the finger went down is a tap (it opens the listing), anything further is a swipe.
 * Distances are in dp (React Native's gesture `dx` / `dy`).
 */
export const TAP_SLOP_DP = 10;

export interface TouchPoint {
  x: number;
  y: number;
}

/**
 * True when a press that began at `start` and ended at `end` is a tap. With no usable start or end
 * point the press is a tap: never swallow a tap because a platform left out coordinates.
 */
export function isTap(start: TouchPoint | null, end: TouchPoint | null, slop: number = TAP_SLOP_DP): boolean {
  if (!start || !end) return true;
  return Math.hypot(end.x - start.x, end.y - start.y) <= slop;
}
