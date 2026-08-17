import { describe, it, expect } from 'vitest';
import { jitterCoord } from '../geo-obfuscation';

// Haversine distance in metres between two coords.
function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const lat1 = (aLat * Math.PI) / 180;
  const lat2 = (bLat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const ADDIS = { lat: 9.0227, lng: 38.7469 };

describe('jitterCoord', () => {
  it('is deterministic for a given id', () => {
    const a = jitterCoord('11111111-1111-1111-1111-111111111111', ADDIS.lat, ADDIS.lng);
    const b = jitterCoord('11111111-1111-1111-1111-111111111111', ADDIS.lat, ADDIS.lng);
    expect(a).toEqual(b);
  });

  it('never returns the exact input coordinate', () => {
    const out = jitterCoord('22222222-2222-2222-2222-222222222222', ADDIS.lat, ADDIS.lng);
    expect(out.lat).not.toBe(ADDIS.lat);
    expect(out.lng).not.toBe(ADDIS.lng);
  });

  it('offsets by 120–250 m so the point stays inside the ~400 m client circle', () => {
    for (let i = 0; i < 200; i++) {
      const id = `id-${i}`;
      const out = jitterCoord(id, ADDIS.lat, ADDIS.lng);
      const d = distanceM(ADDIS.lat, ADDIS.lng, out.lat, out.lng);
      // Algorithm band is [120, 250) m; allow a hair of trig/haversine slack.
      expect(d).toBeGreaterThanOrEqual(119);
      expect(d).toBeLessThanOrEqual(251);
    }
  });

  it('different ids generally produce different offsets', () => {
    const a = jitterCoord('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', ADDIS.lat, ADDIS.lng);
    const b = jitterCoord('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', ADDIS.lat, ADDIS.lng);
    expect(a).not.toEqual(b);
  });

  it('matches the Postgres view formula for a known id (parity anchor)', () => {
    // Reference computed with the same md5-seeded angle/dist algorithm as
    // marketplace-app/db/2026-07-09-map-leakage-and-listing-details.sql.
    const id = '00000000-0000-0000-0000-000000000001';
    const out = jitterCoord(id, ADDIS.lat, ADDIS.lng);
    // Locks the seed/algorithm: any drift breaks this exact value.
    expect(out.lat).toBeCloseTo(9.023449940300251, 9);
    expect(out.lng).toBeCloseTo(38.74539384487839, 9);
  });
});
