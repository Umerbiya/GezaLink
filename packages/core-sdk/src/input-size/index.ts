/**
 * A bound on arrays in untrusted input, applied BEFORE a schema sees it (dec-22 DEP-01, GHSA-mrhx-c7xc-m3w5): zod 3 builds one issue
 * object per bad element, even past `.max()`, so one 2 MB request cost hundreds of megabytes. Keep it in front of zod until zod 4.6.6+.
 */

/** Far above the longest array any endpoint accepts (200). */
export const MAX_INPUT_ARRAY_LENGTH = 1000;

/** True when an array anywhere inside `value` is longer than the bound. Iterative: deep nesting must not overflow the stack. */
export function hasOversizedArray(value: unknown): boolean {
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === null || typeof next !== 'object') continue;
    if (Array.isArray(next) && next.length > MAX_INPUT_ARRAY_LENGTH) return true;
    for (const child of Object.values(next)) pending.push(child);
  }
  return false;
}
