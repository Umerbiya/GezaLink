/**
 * The theme a visitor with no stored preference gets: light on the public marketplace, the system's on the staff console and staff
 * sign-in. A default only (nothing is written to storage), so an explicit choice wins everywhere.
 */
export function defaultThemeFor(pathname: string | null): 'light' | 'system' {
  return /^(\/(en|am))?\/(admin|auth)(\/|$)/.test(pathname ?? '') ? 'system' : 'light';
}
