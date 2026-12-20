import type { AuthSession } from '../types/auth';
import { isStaffRole } from '../roles';

/**
 * Sanitizes a single listing entity before sending it to the client.
 * Enforces Zero-Trust data rules based on the user's role (v2: the three staff roles and `user`).
 */
export function sanitizeListingPayload(
  listing: Record<string, unknown> | null | undefined,
  session: AuthSession,
): Record<string, unknown> | null {
  if (!listing) return null;

  // Clone payload to prevent mutating cached Prisma references
  const sanitized = JSON.parse(JSON.stringify(listing));

  // 1. STAFF BYPASS: the console shows the real record
  if (isStaffRole(session.role)) {
    return sanitized;
  }

  if (session.role === 'user') {
    // The exact pin is the lister's own. Everyone else gets no coordinates from this sanitizer
    // (the public paths jitter them: geo-obfuscation.ts).
    const isOwner = sanitized.owner_id === session.userId;
    if (!isOwner) {
      sanitized.lat = null;
      sanitized.lng = null;
    }
    return sanitized;
  }

  // Default fallback for any unmapped role context
  throw new Error('Security Violation: Unrecognized role context in payload sanitizer');
}

/**
 * High-performance array wrapper to sanitize listing collections.
 */
export function sanitizeListingsArray(
  listings: Array<Record<string, unknown>> | null | undefined,
  session: AuthSession,
): Array<Record<string, unknown> | null> {
  if (!listings) return [];
  return listings.map((listing) => sanitizeListingPayload(listing, session));
}
