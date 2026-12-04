import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { detectSafetyHint, MESSAGE_EDIT_WINDOW_MS, MESSAGE_LIMITS } from './index';

const fixture = JSON.parse(readFileSync(join(__dirname, '../__fixtures__/message-safety.json'), 'utf8')) as {
  cases: Array<{ input: string; expected: 'phone' | 'payment' | null }>;
};

describe('messaging safety hint', () => {
  it.each(fixture.cases)('$input → $expected', ({ input, expected }) => {
    expect(detectSafetyHint(input)).toBe(expected);
  });

  it('is quiet on empty input', () => {
    expect(detectSafetyHint(null)).toBeNull();
    expect(detectSafetyHint(undefined)).toBeNull();
  });
});

describe('messaging limits (spec engagement §1)', () => {
  it('carries the spec numbers', () => {
    expect(MESSAGE_LIMITS).toEqual({ messagesPerMinute: 30, newConversationsPerHour: 10, newConversationsPerDay: 50 });
    expect(MESSAGE_EDIT_WINDOW_MS).toBe(300_000);
  });
});
