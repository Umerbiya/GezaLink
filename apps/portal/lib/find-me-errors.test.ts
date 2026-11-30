import { describe, expect, it } from 'vitest';
import { findMeErrorKey } from './find-me-errors';

describe('findMeErrorKey', () => {
  it('maps each sentence the server can refuse with to its own key', () => {
    expect(findMeErrorKey({ code: 'VALIDATION_ERROR', message: 'That phone number does not look right.' })).toBe('invalidPhone');
    expect(findMeErrorKey({ code: 'VALIDATION_ERROR', message: 'Too many requests. Please wait a little and try again.' })).toBe('rateLimited');
    expect(findMeErrorKey({ code: 'VALIDATION_ERROR', message: 'Tell us what you are looking for.' })).toBe('briefEmpty');
  });

  it('never surfaces an unknown server sentence', () => {
    expect(findMeErrorKey({ code: 'INTERNAL', message: 'Could not submit your request. Please try again.' })).toBe('generic');
    expect(findMeErrorKey({ message: 'relation "x" does not exist' })).toBe('generic');
    expect(findMeErrorKey({})).toBe('generic');
  });
});
