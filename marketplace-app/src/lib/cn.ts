export type ClassValue = string | number | null | undefined | false;

/**
 * Minimal className joiner for NativeWind. Filters out falsy values and joins
 * with spaces. Later classes win by NativeWind's ordering, so caller-supplied
 * `className` passed last overrides component defaults.
 */
export function cn(...inputs: ClassValue[]): string {
  return inputs.filter(Boolean).join(' ');
}
