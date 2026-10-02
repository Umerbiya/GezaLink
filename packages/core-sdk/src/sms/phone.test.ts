import { describe, expect, it } from 'vitest';
import { normalizeMsisdn } from './phone';

describe('normalizeMsisdn', () => {
  it("strips '+' from E.164", () => {
    expect(normalizeMsisdn('+251911639555')).toBe('251911639555');
  });

  it('passes through a bare international number', () => {
    expect(normalizeMsisdn('251911639555')).toBe('251911639555');
  });

  it('promotes a local leading 0 to 251', () => {
    expect(normalizeMsisdn('0911639555')).toBe('251911639555');
  });

  it('prefixes a bare 9XXXXXXXX with 251', () => {
    expect(normalizeMsisdn('911639555')).toBe('251911639555');
  });

  it('strips spaces and dashes', () => {
    expect(normalizeMsisdn('+251 911-639-555')).toBe('251911639555');
    expect(normalizeMsisdn('0911 639 555')).toBe('251911639555');
    expect(normalizeMsisdn('251-911-639-555')).toBe('251911639555');
  });
});
