import type { AuthSession } from '../types/auth';

/**
 * Sanitizes a single listing entity before sending it to the client.
 * Enforces Zero-Trust data rules based on the user's role and asset value.
 */
export function sanitizeListingPayload(listing: any, session: AuthSession): any {
  if (!listing) return null;

  // Clone payload to prevent mutating cached Prisma references
  const sanitized = JSON.parse(JSON.stringify(listing));

  // 1. ADMIN BYPASS: Unconditional pass-through
  if (session.role === 'super_admin' || session.role === 'city_admin') {
    return sanitized;
  }

  // Convert decimal price safely for logical comparison
  const price = sanitized.price ? Number(sanitized.price) : 0;

  // 2. CLIENT ACCESS RULES
  // `direct_owner` is retired — owning/listing is a capability on top of
  // `tenant`, not a distinct role. The Postgres enum no longer has the value
  // (Phase 12 §15.3), and zero rows ever used it, so there's nothing residual
  // to defend against any more.
  if (session.role === 'tenant') {
    const isOwner = sanitized.owner_id === session.userId;
    // Strip exact coordinates unless they are the owner
    if (!isOwner) {
      sanitized.lat = null;
      sanitized.lng = null;
    }
    return sanitized;
  }

  // 3. SALESPERSON ACCESS RULES + HIGH-VALUE THRESHOLD MASKING
  if (session.role === 'subcity_admin') {
    const isRealEstatePremium = price >= 10000000;

    if (isRealEstatePremium) {
      // Redact exact coordinates
      sanitized.lat = null;
      sanitized.lng = null;

      // Redact exact owner contact details if present in the relation
      if (sanitized.owner) {
        sanitized.owner.phone_number = '[Protected Field - Request Formal Showing Upload]';
      }
    }
    return sanitized;
  }

  // 4. LOCAL BROKER RULES (Failsafe fallback)
  if (session.role === 'local_broker') {
    const isLinkedBroker = sanitized.local_broker_id === session.userId;
    if (!isLinkedBroker) {
      sanitized.lat = null;
      sanitized.lng = null;
      if (sanitized.owner) {
        sanitized.owner.phone_number = '[Protected Field - Managed Broker Only]';
      }
    }
    return sanitized;
  }

  // Default fallback for any unmapped role context
  throw new Error('Security Violation: Unrecognized role context in payload sanitizer');
}

/**
 * High-performance array wrapper to sanitize listing collections.
 */
export function sanitizeListingsArray(listings: any[], session: AuthSession): any[] {
  if (!listings) return [];
  return listings.map((listing) => sanitizeListingPayload(listing, session));
}
