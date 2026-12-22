/**
 * Scroll-aware visibility for the listing screen's floating action buttons.
 *
 * Pure, so it is unit-tested without rendering. The rule: near the top of the page the buttons are shown and
 * expanded (icon + label); once the user scrolls they collapse to icons; scrolling down hides them, scrolling
 * up brings them back. Tiny movements and iOS overscroll bounce change nothing.
 */

/** Offset (px) under which the buttons are always visible and expanded. */
export const FAB_TOP_ZONE = 80;
/** A scroll delta (px) smaller than this is jitter and keeps the current state. */
export const FAB_MIN_DELTA = 8;

export interface FabState {
  visible: boolean;
  expanded: boolean;
}

export interface FabScrollInput {
  /** Previous content offset (px). */
  prevY: number;
  /** Current content offset (px). */
  y: number;
  /** Height of the scroll viewport (px); with `contentHeight` it detects bounce at the bottom. */
  viewportHeight?: number;
  /** Height of the scroll content (px). */
  contentHeight?: number;
  /** The state before this scroll event. */
  was: FabState;
}

export const FAB_INITIAL: FabState = { visible: true, expanded: true };

export function nextFabState({ prevY, y, viewportHeight, contentHeight, was }: FabScrollInput): FabState {
  // Overscroll above the top: stay as the top zone says (shown, expanded).
  if (y <= 0) return FAB_INITIAL;

  const expanded = y < FAB_TOP_ZONE;
  if (expanded) return FAB_INITIAL;

  // Overscroll bounce below the end of the content: the offset moves back "up" on its own; ignore it.
  if (viewportHeight != null && contentHeight != null && y + viewportHeight > contentHeight) {
    return { visible: was.visible, expanded: false };
  }

  const delta = y - prevY;
  if (delta >= FAB_MIN_DELTA) return { visible: false, expanded: false };
  if (delta <= -FAB_MIN_DELTA) return { visible: true, expanded: false };
  return { visible: was.visible, expanded: false };
}
