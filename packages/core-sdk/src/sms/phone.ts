/**
 * Normalize any accepted Ethiopian phone form to a bare international MSISDN
 * ("2519XXXXXXXX") — digits only, with no leading '+', spaces, or dashes. This is
 * the exact shape SMS Ethiopia's `msisdn` field requires.
 *
 *   +251 911-639-555  ->  251911639555
 *   251911639555      ->  251911639555
 *   0911639555        ->  251911639555
 *   911639555         ->  251911639555
 *
 * Ported from `supabase/functions/send-sms-hook/phone.ts` (migration plan §6.1)
 * — `packages/api/src/sms.ts`'s `toMsisdn` duplicated this inline; this is now
 * the one implementation both share.
 */
export function normalizeMsisdn(raw: string): string {
  const digits = raw.replace(/\D/g, ''); // strips '+', spaces, dashes, any non-digit
  if (digits.startsWith('251')) return digits; // already international
  if (digits.startsWith('0')) return `251${digits.slice(1)}`; // local 09XX… -> 2519XX…
  return `251${digits}`; // bare 9XXXXXXXX (or other) -> prefix country code
}
