/**
 * `listings.rejection_reason` holds `code` or `code: note` (`formatRejection` in the service). Client-safe copy of `parseRejection`,
 * because the service's index is server code; `rejection.test.ts` pins the two together.
 */
export function parseRejection(stored: string | null | undefined): { code: string; note: string | null } | null {
  if (!stored) return null;
  const i = stored.indexOf(': ');
  return i === -1 ? { code: stored, note: null } : { code: stored.slice(0, i), note: stored.slice(i + 2) };
}
