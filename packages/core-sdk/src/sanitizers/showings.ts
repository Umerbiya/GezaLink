import type { AuthSession } from '../types/auth';

/**
 * Sanitizes a showing request entity to enforce the anti-bypass protocol.
 * Redacts coordinates and contact numbers until details_unlocked is set to true.
 */
export function sanitizeShowingPayload(showing: any, session: AuthSession): any {
  if (!showing) return null;

  // Clone payload to prevent mutating cached Prisma references
  const sanitized = JSON.parse(JSON.stringify(showing));

  // 1. ADMIN BYPASS: Unconditional pass-through
  if (session.role === 'super_admin' || session.role === 'city_admin') {
    return sanitized;
  }

  // 2. ANTI-BYPASS COMPLIANCE CHECKS
  const isUnlocked = sanitized.details_unlocked === true;

  if (!isUnlocked) {
    // Redact coordinates and exact listing data if nested
    if (sanitized.listing) {
      sanitized.listing.lat = null;
      sanitized.listing.lng = null;
      
      // Mask property address/exact coordinates
      if (sanitized.listing.owner) {
        sanitized.listing.owner.phone_number = '[Protected - Showing Verification Required]';
      }
    }

    // Redact client phone details
    if (sanitized.client) {
      sanitized.client.phone_number = '[Protected - Showing Verification Required]';
    }

    // Redact salesperson contact details
    if (sanitized.assigned_salesperson) {
      if (sanitized.assigned_salesperson.phone_number) {
        sanitized.assigned_salesperson.phone_number = '[Protected - Showing Verification Required]';
      }
      if (sanitized.assigned_salesperson.profile) {
        sanitized.assigned_salesperson.profile.phone_number = '[Protected - Showing Verification Required]';
      }
    }
  }

  return sanitized;
}

/**
 * High-performance array wrapper to sanitize showing collections.
 */
export function sanitizeShowingsArray(showings: any[], session: AuthSession): any[] {
  if (!showings) return [];
  return showings.map((showing) => sanitizeShowingPayload(showing, session));
}
