/**
 * The decisions of the feed card's photo pager, kept pure so they can be tested.
 *
 * Why the pager is driven by the JS touch responder and not by a native horizontal scroll view: on the
 * physical Samsung A06 a horizontal drag that lasted about 400 ms or more was never claimed by the native
 * scroll view inside the card (the photo did not move at all, and before `tap-slop.ts` the release opened
 * the listing). The same slow drags do reach the JS responder, so the pager listens there.
 * Distances are dp, velocities dp per millisecond (React Native `PanResponder` units).
 */

/** How far (dp) a finger must travel sideways before the pager claims the gesture. */
export const PAN_ACTIVATE_DP = 8;
/** A sideways drag must be this many times longer than it is tall to be a photo swipe, not a scroll. */
export const PAN_AXIS_RATIO = 1.5;
/** Share of a page that must be dragged to turn it without a flick. */
export const PAGE_TURN_SHARE = 0.2;
/** Flick speed (dp / ms) that turns the page whatever the distance. */
export const FLICK_VELOCITY = 0.3;
/** How much of a drag past the first or last photo is followed (a rubber band). */
export const EDGE_RESISTANCE = 0.3;

/** True when a drag that started on the photo is a sideways swipe the pager should take. */
export function shouldClaimPan(dx: number, dy: number): boolean {
  const ax = Math.abs(dx);
  return ax > PAN_ACTIVATE_DP && ax > Math.abs(dy) * PAN_AXIS_RATIO;
}

/** The page to settle on when the finger lifts. */
export function settleIndex(input: { active: number; count: number; width: number; dx: number; vx: number }): number {
  const { active, count, width, dx, vx } = input;
  if (count <= 1 || width <= 0) return 0;
  const clamp = (n: number) => Math.min(Math.max(n, 0), count - 1);
  // A flick decides by its direction; a slow drag by how far it went.
  if (Math.abs(vx) >= FLICK_VELOCITY) return clamp(active + (vx < 0 ? 1 : -1));
  if (Math.abs(dx) >= width * PAGE_TURN_SHARE) return clamp(active + (dx < 0 ? 1 : -1));
  return clamp(active);
}

/** The strip's translateX while dragging, with a rubber band past either end. */
export function dragOffset(input: { active: number; count: number; width: number; dx: number }): number {
  const { active, count, width, dx } = input;
  const raw = -active * width + dx;
  const min = -(Math.max(count, 1) - 1) * width;
  if (raw > 0) return raw * EDGE_RESISTANCE;
  if (raw < min) return min + (raw - min) * EDGE_RESISTANCE;
  return raw;
}

/** The strip's resting translateX for a page. */
export function pageOffset(index: number, width: number): number {
  return -index * width;
}

/** Whether slide `i` should hold an image: the shown photo and its neighbours, so a card never starts 20 downloads. */
export function isSlideLive(i: number, active: number): boolean {
  return Math.abs(i - active) <= 1;
}
