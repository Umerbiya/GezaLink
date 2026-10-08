import { describe, expect, it } from 'vitest';

import { conversionTone, fmtMinutes, fmtPct } from './report-meta';

describe('report formatting', () => {
  it('formats minutes in the largest sensible unit', () => {
    expect(fmtMinutes(null)).toBe('—');
    expect(fmtMinutes(45)).toBe('45m');
    expect(fmtMinutes(90)).toBe('1.5h');
    expect(fmtMinutes(2880)).toBe('2d');
  });

  it('formats a ratio as a one-decimal percentage', () => {
    expect(fmtPct(0)).toBe('0%');
    expect(fmtPct(0.4286)).toBe('42.9%');
    expect(fmtPct(1)).toBe('100%');
  });

  it('colours conversion by threshold', () => {
    expect(conversionTone(50)).toContain('emerald');
    expect(conversionTone(20)).toContain('amber');
    expect(conversionTone(19.9)).toContain('red');
  });
});
