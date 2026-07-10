/**
 * Tiny className joiner (clsx-lite). Filters falsy values so conditional
 * `cond && 'class'` expressions are safe.
 */
export function cn(...inputs: (string | false | null | undefined)[]): string {
  return inputs.filter(Boolean).join(' ');
}
