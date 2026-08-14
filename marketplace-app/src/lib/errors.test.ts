import { describe, expect, it } from '@jest/globals';

import { AppError, classifyError, isRetryableKind } from '@/lib/errors';

describe('classifyError', () => {
  it('reports no-internet whenever the device is offline, regardless of the error', () => {
    expect(classifyError(new Error('anything'), false)).toBe('no-internet');
    expect(classifyError({ status: 500 }, false)).toBe('no-internet');
  });

  it('unwraps a pre-classified AppError even while offline', () => {
    expect(classifyError(new AppError('maintenance'), false)).toBe('maintenance');
  });

  it('classifies an AbortController timeout', () => {
    const err = new DOMException('Aborted', 'AbortError');
    expect(classifyError(err, true)).toBe('timeout');
  });

  it('maps Supabase AuthError-shaped status codes', () => {
    expect(classifyError({ status: 401, message: 'invalid token' }, true)).toBe('unauthorized');
    expect(classifyError({ status: 403, message: 'nope' }, true)).toBe('forbidden');
    expect(classifyError({ statusCode: 404 }, true)).toBe('not-found');
    expect(classifyError({ status: 503 }, true)).toBe('server-unavailable');
  });

  it('maps PostgrestError codes', () => {
    expect(classifyError({ code: '42501', message: 'permission denied' }, true)).toBe('forbidden');
    expect(classifyError({ code: 'PGRST116', message: 'no rows' }, true)).toBe('not-found');
  });

  it('maps known RPC RAISE-message sentinels', () => {
    expect(classifyError(new Error('unauthenticated'), true)).toBe('unauthorized');
    expect(classifyError(new Error('not_an_owner'), true)).toBe('forbidden');
    expect(classifyError(new Error('not_found'), true)).toBe('not-found');
  });

  it('treats a network-layer fetch failure while "online" as server-unavailable', () => {
    expect(classifyError(new TypeError('Network request failed'), true)).toBe('server-unavailable');
    expect(classifyError(new TypeError('Failed to fetch'), true)).toBe('server-unavailable');
  });

  it('detects a maintenance sentinel in the error message', () => {
    expect(classifyError(new Error('Scheduled MAINTENANCE in progress'), true)).toBe('maintenance');
  });

  it('falls back to unexpected for anything unrecognized', () => {
    expect(classifyError(new TypeError("Cannot read properties of undefined"), true)).toBe('unexpected');
    expect(classifyError('a plain string', true)).toBe('unexpected');
    expect(classifyError(null, true)).toBe('unexpected');
  });
});

describe('isRetryableKind', () => {
  it('flags transient/recoverable kinds as retryable', () => {
    expect(isRetryableKind('no-internet')).toBe(true);
    expect(isRetryableKind('server-unavailable')).toBe(true);
    expect(isRetryableKind('timeout')).toBe(true);
    expect(isRetryableKind('maintenance')).toBe(true);
    expect(isRetryableKind('unexpected')).toBe(true);
  });

  it('flags non-transient kinds as not retryable', () => {
    expect(isRetryableKind('unauthorized')).toBe(false);
    expect(isRetryableKind('forbidden')).toBe(false);
    expect(isRetryableKind('not-found')).toBe(false);
  });
});
