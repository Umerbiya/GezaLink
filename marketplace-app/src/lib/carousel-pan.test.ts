import { describe, expect, it } from '@jest/globals';

import {
  dragOffset,
  EDGE_RESISTANCE,
  FLICK_VELOCITY,
  isSlideLive,
  pageOffset,
  PAN_ACTIVATE_DP,
  settleIndex,
  shouldClaimPan,
} from './carousel-pan';

describe('shouldClaimPan', () => {
  it('claims a clear sideways drag in either direction', () => {
    expect(shouldClaimPan(-30, 2)).toBe(true);
    expect(shouldClaimPan(30, -4)).toBe(true);
  });

  it('does not claim a tap or a tiny wobble', () => {
    expect(shouldClaimPan(0, 0)).toBe(false);
    expect(shouldClaimPan(PAN_ACTIVATE_DP, 0)).toBe(false);
    expect(shouldClaimPan(4, 1)).toBe(false);
  });

  it('leaves a vertical or diagonal drag to the feed', () => {
    expect(shouldClaimPan(2, 40)).toBe(false);
    expect(shouldClaimPan(20, 20)).toBe(false);
    expect(shouldClaimPan(20, 14)).toBe(false); // 20 < 14 * 1.5
    expect(shouldClaimPan(24, 14)).toBe(true);
  });
});

describe('settleIndex', () => {
  const base = { count: 5, width: 300 };

  it('turns the page for a slow drag past a fifth of the width (the case native scrolling missed)', () => {
    expect(settleIndex({ ...base, active: 0, dx: -80, vx: -0.01 })).toBe(1);
    expect(settleIndex({ ...base, active: 2, dx: 80, vx: 0.01 })).toBe(1);
  });

  it('snaps back for a short slow drag', () => {
    expect(settleIndex({ ...base, active: 1, dx: -40, vx: -0.02 })).toBe(1);
    expect(settleIndex({ ...base, active: 1, dx: 40, vx: 0.02 })).toBe(1);
  });

  it('turns the page for a flick even over a short distance', () => {
    expect(settleIndex({ ...base, active: 1, dx: -15, vx: -FLICK_VELOCITY })).toBe(2);
    expect(settleIndex({ ...base, active: 1, dx: 15, vx: FLICK_VELOCITY })).toBe(0);
  });

  it('lets the flick direction win over the drag direction', () => {
    expect(settleIndex({ ...base, active: 1, dx: 100, vx: -0.6 })).toBe(2);
  });

  it('never leaves the first or last photo', () => {
    expect(settleIndex({ ...base, active: 0, dx: 200, vx: 0.9 })).toBe(0);
    expect(settleIndex({ ...base, active: 4, dx: -200, vx: -0.9 })).toBe(4);
  });

  it('stays put with one photo or an unmeasured width', () => {
    expect(settleIndex({ active: 0, count: 1, width: 300, dx: -200, vx: -1 })).toBe(0);
    expect(settleIndex({ active: 0, count: 5, width: 0, dx: -200, vx: -1 })).toBe(0);
  });
});

describe('dragOffset', () => {
  it('follows the finger inside the strip', () => {
    expect(dragOffset({ active: 1, count: 5, width: 300, dx: -50 })).toBe(-350);
    expect(dragOffset({ active: 1, count: 5, width: 300, dx: 50 })).toBe(-250);
  });

  it('applies a rubber band past the first and last photo', () => {
    expect(dragOffset({ active: 0, count: 5, width: 300, dx: 100 })).toBeCloseTo(100 * EDGE_RESISTANCE);
    expect(dragOffset({ active: 4, count: 5, width: 300, dx: -100 })).toBeCloseTo(-1200 - 100 * EDGE_RESISTANCE);
  });

  it('is the page offset when not dragging', () => {
    expect(dragOffset({ active: 3, count: 5, width: 300, dx: 0 })).toBe(pageOffset(3, 300));
  });
});

describe('isSlideLive', () => {
  it('holds the shown photo and its neighbours only', () => {
    expect([0, 1, 2, 3, 4].map((i) => isSlideLive(i, 2))).toEqual([false, true, true, true, false]);
    expect([0, 1, 2].map((i) => isSlideLive(i, 0))).toEqual([true, true, false]);
  });
});
