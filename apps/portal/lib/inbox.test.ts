import { describe, expect, it } from 'vitest';
import { imageProblem, parseQuickReplies, quickRepliesFromText, withinEditWindow } from './inbox';

describe('inbox helpers (portal)', () => {
  it('allows an edit for five minutes after sending', () => {
    const sent = Date.parse('2026-12-05T10:00:00Z');
    expect(withinEditWindow('2026-12-05T10:00:00Z', sent + 4 * 60_000)).toBe(true);
    expect(withinEditWindow('2026-12-05T10:00:00Z', sent + 5 * 60_000)).toBe(false);
  });

  it('takes JPG, PNG and WebP photos up to 10 MB', () => {
    expect(imageProblem({ type: 'image/jpeg', size: 1_000 })).toBeNull();
    expect(imageProblem({ type: 'image/webp', size: 10 * 1024 * 1024 })).toBeNull();
    expect(imageProblem({ type: 'image/gif', size: 1_000 })).toBe('unsupported_format');
    expect(imageProblem({ type: 'application/pdf', size: 1_000 })).toBe('unsupported_format');
    expect(imageProblem({ type: 'image/png', size: 10 * 1024 * 1024 + 1 })).toBe('file_too_large');
  });

  it('turns the editor text into one reply per line', () => {
    expect(quickRepliesFromText('Yes\n\n  Yes \nCall me  later')).toEqual(['Yes', 'Call me later']);
    expect(quickRepliesFromText('   \n')).toEqual([]);
  });

  it('reads the stored list per language and survives a corrupt value', () => {
    const raw = JSON.stringify({ en: ['Hello', ' '], am: ['ሰላም'] });
    expect(parseQuickReplies(raw, 'en')).toEqual(['Hello']);
    expect(parseQuickReplies(raw, 'am')).toEqual(['ሰላም']);
    expect(parseQuickReplies('', 'en')).toEqual([]);
    expect(parseQuickReplies('{not json', 'en')).toEqual([]);
    expect(parseQuickReplies(JSON.stringify({ en: 'nope' }), 'en')).toEqual([]);
  });
});
