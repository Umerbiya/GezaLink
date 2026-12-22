import { describe, expect, it } from 'vitest';
import { hasOversizedArray, MAX_INPUT_ARRAY_LENGTH } from './index';

describe('hasOversizedArray', () => {
  const long = Array(MAX_INPUT_ARRAY_LENGTH + 1).fill(1);

  it('finds a long array at the top and nested anywhere', () => {
    expect(hasOversizedArray(long)).toBe(true);
    expect(hasOversizedArray({ a: { b: [{ c: long }] } })).toBe(true);
  });

  it('allows arrays up to the limit and every non-array value', () => {
    for (const value of [undefined, null, 'x'.repeat(10_000), 3, {}, [], Array(MAX_INPUT_ARRAY_LENGTH).fill({}), { a: [[1], [2]] }]) {
      expect(hasOversizedArray(value)).toBe(false);
    }
  });

  it('walks deep nesting without overflowing the stack', () => {
    let value: unknown = long;
    for (let i = 0; i < 100_000; i += 1) value = [value];
    expect(hasOversizedArray(value)).toBe(true);
  });
});
