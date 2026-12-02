/**
 * Client-safe copy of the agency rules in `modules/identity/rules.ts` (its index is server code). `agency.test.ts` pins both to
 * the service.
 */
export const AGENCY_LANGUAGES = ['en', 'am', 'om', 'ti', 'so', 'aa'] as const;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MIN_SLUG = 3;
const MAX_SLUG = 60;

export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
}

export const isValidSlug = (slug: string): boolean => slug.length >= MIN_SLUG && slug.length <= MAX_SLUG && SLUG_PATTERN.test(slug);
