/**
 * Server-side input sanitization utilities.
 * IMPORTANT: These run server-side only. Never rely on client-side sanitization
 * as the sole security measure.
 */

// ============================================================================
// HTML / XSS Stripping
// ============================================================================

/**
 * Strip all HTML tags and common XSS vectors from a string.
 * Uses a safe regex approach — no DOM, no DOMPurify dependency needed server-side.
 */
export function stripHtml(input: string): string {
  if (!input) return '';
  return input
    // Remove script/style/on* attribute blocks first
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    // Remove all remaining HTML tags
    .replace(/<[^>]+>/g, '')
    // Decode common HTML entities to prevent double-encoding attacks
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    // Re-strip any decoded tags
    .replace(/<[^>]+>/g, '')
    .trim();
}

// ============================================================================
// Text field sanitization
// ============================================================================

export interface SanitizeTextOptions {
  /** Maximum character length (enforced server-side) */
  maxLength?: number;
  /** Whether to strip HTML (default: true) */
  stripTags?: boolean;
}

/**
 * Sanitize a plain-text field: trim whitespace, enforce max length, optionally strip HTML.
 */
export function sanitizeText(
  input: unknown,
  options: SanitizeTextOptions = {}
): string {
  const { maxLength = 10_000, stripTags = true } = options;

  if (typeof input !== 'string') return '';
  let val = input.trim();
  if (stripTags) val = stripHtml(val);
  return val.slice(0, maxLength);
}

// ============================================================================
// Coordinate validation
// ============================================================================

/**
 * Validate latitude is within bounds [-90, 90].
 */
export function isValidLatitude(lat: number): boolean {
  return typeof lat === 'number' && isFinite(lat) && lat >= -90 && lat <= 90;
}

/**
 * Validate longitude is within bounds [-180, 180].
 */
export function isValidLongitude(lng: number): boolean {
  return typeof lng === 'number' && isFinite(lng) && lng >= -180 && lng <= 180;
}

/**
 * Parse and validate a coordinate pair.
 * Returns null if invalid.
 */
export function parseCoordinates(
  lat: unknown,
  lng: unknown
): { lat: number; lng: number } | null {
  const latNum = typeof lat === 'string' ? parseFloat(lat) : Number(lat);
  const lngNum = typeof lng === 'string' ? parseFloat(lng) : Number(lng);
  if (!isValidLatitude(latNum) || !isValidLongitude(lngNum)) return null;
  return { lat: latNum, lng: lngNum };
}

// ============================================================================
// Phone number sanitization
// ============================================================================

/**
 * Sanitize phone to digits only (keeps leading +).
 */
export function sanitizePhone(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.replace(/[^\d+]/g, '').slice(0, 20);
}

// ============================================================================
// MIME type whitelist
// ============================================================================

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export function isAllowedImageMimeType(
  mimeType: string
): mimeType is AllowedImageMimeType {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType);
}

/**
 * Validate image magic bytes from a buffer's first 12 bytes.
 * This prevents extension-spoofing attacks (e.g., a .exe disguised as .jpg).
 */
export function detectMimeTypeFromBytes(
  bytes: Uint8Array
): AllowedImageMimeType | null {
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png';
  // WebP: 52 49 46 46 ?? ?? ?? ?? 57 45 42 50
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp';
  // GIF: 47 49 46 38
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  )
    return 'image/gif';
  return null;
}
