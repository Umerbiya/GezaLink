/** A listing is "New" for its first week live. */
export const NEW_LISTING_DAYS = 7;

/** True when `activatedAt` (ISO) is within {@link NEW_LISTING_DAYS} of `now`. Absent or future dates are not new. */
export function isNewListing(activatedAt: string | null | undefined, now: number = Date.now()): boolean {
  if (!activatedAt) return false;
  const at = Date.parse(activatedAt);
  if (!Number.isFinite(at) || at > now) return false;
  return now - at <= NEW_LISTING_DAYS * 24 * 60 * 60 * 1000;
}
