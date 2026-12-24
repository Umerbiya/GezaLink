import { describe, expect, it } from '@jest/globals';

import { isTap, TAP_SLOP_DP } from './tap-slop';

describe('isTap', () => {
  it('treats a press that stayed put as a tap', () => {
    expect(isTap({ x: 100, y: 300 }, { x: 100, y: 300 })).toBe(true);
  });

  it('allows a small wobble up to the slop, in any direction', () => {
    expect(isTap({ x: 100, y: 300 }, { x: 100 + TAP_SLOP_DP, y: 300 })).toBe(true);
    expect(isTap({ x: 100, y: 300 }, { x: 100, y: 300 - TAP_SLOP_DP })).toBe(true);
    expect(isTap({ x: 100, y: 300 }, { x: 105, y: 305 })).toBe(true); // ~7.07 dp
  });

  it('treats a horizontal drag (a photo swipe) as not a tap', () => {
    expect(isTap({ x: 560, y: 545 }, { x: 160, y: 545 })).toBe(false);
    expect(isTap({ x: 100, y: 300 }, { x: 100 + TAP_SLOP_DP + 1, y: 300 })).toBe(false);
  });

  it('treats a vertical drag as not a tap', () => {
    expect(isTap({ x: 100, y: 800 }, { x: 100, y: 400 })).toBe(false);
  });

  it('measures the straight-line distance, so a diagonal drag past the slop is not a tap', () => {
    expect(isTap({ x: 0, y: 0 }, { x: 8, y: 8 })).toBe(false); // ~11.3 dp
  });

  it('never swallows a tap when a coordinate is missing', () => {
    expect(isTap(null, { x: 1, y: 1 })).toBe(true);
    expect(isTap({ x: 1, y: 1 }, null)).toBe(true);
    expect(isTap(null, null)).toBe(true);
  });

  it('honours a custom slop', () => {
    expect(isTap({ x: 0, y: 0 }, { x: 20, y: 0 }, 24)).toBe(true);
    expect(isTap({ x: 0, y: 0 }, { x: 20, y: 0 }, 5)).toBe(false);
  });
});
