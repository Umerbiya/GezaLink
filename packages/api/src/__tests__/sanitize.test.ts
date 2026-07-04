import { describe, it, expect } from 'vitest';
import {
  stripHtml,
  sanitizeText,
  isValidLatitude,
  isValidLongitude,
  parseCoordinates,
  sanitizePhone,
  isAllowedImageMimeType,
  detectMimeTypeFromBytes,
} from '../sanitize';

// Security-relevant input sanitization. These run at the trust boundary
// (public submit/lead flows), so their behavior is worth pinning down.

describe('stripHtml', () => {
  it('removes script blocks and tags', () => {
    expect(stripHtml('<script>alert(1)</script>hello')).toBe('hello');
    expect(stripHtml('<b>bold</b> text')).toBe('bold text');
  });

  it('neutralizes entity-encoded tags (no double-encoding bypass)', () => {
    expect(stripHtml('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('alert(1)');
  });

  it('returns empty string for empty input', () => {
    expect(stripHtml('')).toBe('');
  });
});

describe('sanitizeText', () => {
  it('trims, strips tags, and enforces maxLength', () => {
    expect(sanitizeText('  <i>hi</i>  ')).toBe('hi');
    expect(sanitizeText('abcdef', { maxLength: 3 })).toBe('abc');
  });

  it('returns empty string for non-string input', () => {
    expect(sanitizeText(42)).toBe('');
    expect(sanitizeText(null)).toBe('');
    expect(sanitizeText(undefined)).toBe('');
  });

  it('can preserve tags when stripTags is false', () => {
    expect(sanitizeText('<b>x</b>', { stripTags: false })).toBe('<b>x</b>');
  });
});

describe('coordinate validation', () => {
  it('bounds latitude to [-90, 90] and longitude to [-180, 180]', () => {
    expect(isValidLatitude(9.03)).toBe(true); // Addis Ababa
    expect(isValidLatitude(91)).toBe(false);
    expect(isValidLatitude(NaN)).toBe(false);
    expect(isValidLongitude(38.74)).toBe(true);
    expect(isValidLongitude(-181)).toBe(false);
  });

  it('parseCoordinates accepts strings and returns null when out of range', () => {
    expect(parseCoordinates('9.03', '38.74')).toEqual({ lat: 9.03, lng: 38.74 });
    expect(parseCoordinates(9.03, 200)).toBeNull();
    expect(parseCoordinates('not-a-number', '38.74')).toBeNull();
  });
});

describe('sanitizePhone', () => {
  it('keeps digits and a leading +, drops everything else', () => {
    expect(sanitizePhone('+251 (91) 234-5678')).toBe('+251912345678');
    expect(sanitizePhone('abc')).toBe('');
    expect(sanitizePhone(12345)).toBe('');
  });
});

describe('image MIME validation', () => {
  it('whitelists only known image mime types', () => {
    expect(isAllowedImageMimeType('image/jpeg')).toBe(true);
    expect(isAllowedImageMimeType('image/png')).toBe(true);
    expect(isAllowedImageMimeType('application/pdf')).toBe(false);
    expect(isAllowedImageMimeType('image/svg+xml')).toBe(false);
  });

  it('detects real type from magic bytes (anti extension-spoofing)', () => {
    expect(detectMimeTypeFromBytes(new Uint8Array([0xff, 0xd8, 0xff]))).toBe('image/jpeg');
    expect(detectMimeTypeFromBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('image/png');
    expect(detectMimeTypeFromBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38]))).toBe('image/gif');

    const webp = new Uint8Array(12);
    webp.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    webp.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
    expect(detectMimeTypeFromBytes(webp)).toBe('image/webp');

    // A PE/exe header disguised as an image → rejected.
    expect(detectMimeTypeFromBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]))).toBeNull();
  });
});
