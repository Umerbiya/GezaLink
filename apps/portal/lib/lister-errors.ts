/**
 * Turns a failed lister action into the key of the copy that explains it (S3.5). Server actions carry the bare snake_case code in
 * `error.message` (`invalid_status`, `phone_not_verified`, ...); a code with no copy of its own falls back to the generic line.
 * Pure, so a test can walk every code the dashboard and the wizard can see against both message files.
 */

export const DASHBOARD_ERROR_CODES = [
  'invalid_status', 'forbidden', 'account_suspended', 'not_found', 'phone_not_verified', 'incomplete_listing',
  'text_policy_violation',
] as const;

export const AGENCY_ERROR_CODES = [
  'invalid_business_name', 'invalid_slug', 'slug_taken', 'already_agency', 'not_agency', 'invalid_phone', 'invalid_website',
  'invalid_about', 'invalid_languages', 'invalid_sub_city', 'invalid_media_key', 'file_too_large', 'unsupported_format', 'forbidden',
  'account_suspended',
] as const;

export function errorKey(namespace: 'dashboard' | 'agencyForm', error: { code?: string; message?: string } | null | undefined): string {
  const known: readonly string[] = namespace === 'dashboard'
    ? [...DASHBOARD_ERROR_CODES, 'UNAUTHENTICATED']
    : AGENCY_ERROR_CODES;
  const code = error?.code === 'UNAUTHENTICATED' ? 'UNAUTHENTICATED' : error?.message ?? '';
  return `errors.${known.includes(code) ? code : 'generic'}`;
}
