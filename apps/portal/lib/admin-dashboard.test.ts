import { describe, expect, it } from 'vitest';

import { funnelSteps, oldestWord, queueTone, queueWord } from './admin-dashboard';

describe('queue state', () => {
  it('is calm when empty, neutral when waiting, a problem when past the SLA', () => {
    expect(queueTone(0, 0)).toBe('success');
    expect(queueTone(4, 0)).toBe('info');
    expect(queueTone(4, 1)).toBe('danger');
  });

  it('always says it in words, never by colour alone', () => {
    expect(queueWord(0, 0, 24)).toBe('Nothing waiting');
    expect(queueWord(3, 0, 24)).toBe('Within the 24 h SLA');
    expect(queueWord(3, 2, 48)).toBe('2 past the 48 h SLA');
  });

  it('names the oldest wait only when something waits', () => {
    expect(oldestWord(null, 0)).toBeNull();
    expect(oldestWord(90, 0)).toBeNull();
    expect(oldestWord(null, 2)).toBeNull();
    expect(oldestWord(190, 2)).toBe('Oldest: 3 h 10 min');
  });
});

describe('the funnel', () => {
  it('lays out started, paid for, live as shares of the first step', () => {
    const steps = funnelSteps({ days: 30, drafts: 200, slot: 120, paid_slot: 30, live: 90 });
    expect(steps.map((s) => [s.label, s.count, s.percent])).toEqual([
      ['Started', 200, 100],
      ['Paid for', 120, 60],
      ['Live', 90, 45],
    ]);
    expect(steps[1]!.detail).toBe('30 paid, 90 free window');
    expect(steps[2]!.detail).toBe('75% of those holding a slot went live');
  });

  it('does not divide by zero', () => {
    const steps = funnelSteps({ days: 30, drafts: 0, slot: 0, paid_slot: 0, live: 0 });
    expect(steps.map((s) => s.percent)).toEqual([0, 0, 0]);
    expect(steps[1]!.detail).toBe('None holds a slot yet');
  });
});
