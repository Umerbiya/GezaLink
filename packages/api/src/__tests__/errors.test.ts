import { describe, it, expect } from 'vitest';
import { appError, ok, err } from '../errors';

// The ServerActionResult contract: every server action returns { data, error }
// and never throws to the client. appError maps each code to a stable HTTP status.

describe('appError', () => {
  it('maps codes to their canonical HTTP status', () => {
    expect(appError('UNAUTHORIZED').status).toBe(401);
    expect(appError('FORBIDDEN').status).toBe(403);
    expect(appError('NOT_FOUND').status).toBe(404);
    expect(appError('VALIDATION_ERROR').status).toBe(422);
    expect(appError('CONFLICT').status).toBe(409);
    expect(appError('INTERNAL').status).toBe(500);
    expect(appError('COMMISSION_SPLIT_INVALID').status).toBe(422);
    expect(appError('BOOST_CAP_REACHED').status).toBe(409);
  });

  it('defaults the message to a humanized code when omitted', () => {
    expect(appError('NOT_FOUND').message).toBe('not found');
    expect(appError('BOOST_CAP_REACHED').message).toBe('boost cap reached');
  });

  it('uses a provided message verbatim', () => {
    const e = appError('VALIDATION_ERROR', 'Shares must sum to 100');
    expect(e.message).toBe('Shares must sum to 100');
    expect(e.code).toBe('VALIDATION_ERROR');
  });
});

describe('ok / err result helpers', () => {
  it('ok wraps data with a null error', () => {
    expect(ok({ id: '1' })).toEqual({ data: { id: '1' }, error: null });
  });

  it('err wraps an appError with null data', () => {
    const result = err('NOT_FOUND', 'gone');
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({ code: 'NOT_FOUND', message: 'gone', status: 404 });
  });
});
