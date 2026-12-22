import { describe, expect, it } from '@jest/globals';
import { FAB_INITIAL, FAB_MIN_DELTA, FAB_TOP_ZONE, nextFabState, type FabState } from './fab-visibility';

const shown: FabState = { visible: true, expanded: false };
const hidden: FabState = { visible: false, expanded: false };

describe('nextFabState', () => {
  it('is visible and expanded at the top', () => {
    expect(nextFabState({ prevY: 0, y: 0, was: FAB_INITIAL })).toEqual(FAB_INITIAL);
    expect(nextFabState({ prevY: 10, y: FAB_TOP_ZONE - 1, was: hidden })).toEqual(FAB_INITIAL);
  });

  it('treats a negative offset (pull-down overscroll) as the top', () => {
    expect(nextFabState({ prevY: 40, y: -30, was: hidden })).toEqual(FAB_INITIAL);
  });

  it('collapses to icons once past the top zone', () => {
    expect(nextFabState({ prevY: FAB_TOP_ZONE - 1, y: FAB_TOP_ZONE, was: FAB_INITIAL }).expanded).toBe(false);
  });

  it('hides when scrolling down past the threshold', () => {
    expect(nextFabState({ prevY: 200, y: 200 + FAB_MIN_DELTA, was: shown })).toEqual(hidden);
  });

  it('shows again when scrolling up', () => {
    expect(nextFabState({ prevY: 400, y: 400 - FAB_MIN_DELTA, was: hidden })).toEqual(shown);
  });

  it('ignores jitter smaller than the minimum delta', () => {
    expect(nextFabState({ prevY: 300, y: 300 + FAB_MIN_DELTA - 1, was: shown })).toEqual(shown);
    expect(nextFabState({ prevY: 300, y: 300 - FAB_MIN_DELTA + 1, was: hidden })).toEqual(hidden);
  });

  it('ignores the bounce past the end of the content', () => {
    // viewport 800 + offset 1250 > content 2000: the offset is overshooting, whatever its direction
    expect(nextFabState({ prevY: 1300, y: 1250, viewportHeight: 800, contentHeight: 2000, was: hidden })).toEqual(hidden);
    expect(nextFabState({ prevY: 1100, y: 1250, viewportHeight: 800, contentHeight: 2000, was: shown })).toEqual(shown);
  });
});
