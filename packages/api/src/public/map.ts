import 'server-only';
import { prisma } from '@Gezalink/database';
import { Prisma } from '@Gezalink/database';
import type { SearchFilters, SearchListingResult } from './search';
import { buildWhere, buildOrderBy, cardsFor, serializeCards, SEARCH_SELECT, smartSearchOn, toInterpretationResult, type SearchResultInterpretation } from './search';
import { smartMap } from '../modules/discovery/search';
import type { SearchQuery } from '@Gezalink/core-sdk/search';
import { jitterCoord } from '../geo-obfuscation';

export type LatLng = { lat: number; lng: number };

export type MapPin = {
  id: string;
  lat: number;
  lng: number;
  price: string;
  purpose: string;
  property_type: string;
  title: string;
  primary_image_url: string | null;
  // When false, `lat`/`lng` are deterministically jittered (never the true pin)
  // and the client must draw a generalized-area circle instead of an exact marker.
  show_map: boolean;
};

export type MapViewResult = {
  /** Map markers for the current viewport (jittered when show_map = false). */
  pins: MapPin[];
  /** Full card payloads for the same listings, powering the split-view list. */
  listings: SearchListingResult[];
  /** True match count for the viewport (may exceed the returned cap). */
  total: number;
  /** Smart search only: what the text was read as. */
  interpretation?: SearchResultInterpretation;
};

const MAP_VIEW_CAP = 200;

/**
 * Bounds-driven split-view fetch: returns the map pins AND the full property-card
 * payloads for the same set of listings in one round-trip, so the list beside the
 * map always mirrors the markers. Reuses the search select/serializer/ordering so
 * cards match the /listings feed, and keeps the anti-leakage jitter for pins.
 */
export async function getMapViewListings(
  bounds: { sw: LatLng; ne: LatLng },
  filters: SearchFilters
): Promise<MapViewResult> {
  if (await smartSearchOn()) return getSmartMapView(bounds, filters);
  const where: Prisma.ListingWhereInput = {
    ...buildWhere(filters),
    lat: { gte: bounds.sw.lat, lte: bounds.ne.lat },
    lng: { gte: bounds.sw.lng, lte: bounds.ne.lng },
  };

  const [rows, total] = await Promise.all([
    prisma.listing.findMany({
      where,
      select: { ...SEARCH_SELECT, lat: true, lng: true, show_map: true },
      orderBy: buildOrderBy(filters.sort ?? 'newest'),
      take: MAP_VIEW_CAP,
    }),
    prisma.listing.count({ where }),
  ]);

  const listings = await serializeCards(rows);

  const pins: MapPin[] = rows.map((row) => {
    const exactLat = Number(row.lat!.toString());
    const exactLng = Number(row.lng!.toString());
    // ANTI-LEAKAGE: the true pin only leaves the server when show_map = true.
    const { lat, lng } = row.show_map
      ? { lat: exactLat, lng: exactLng }
      : jitterCoord(row.id, exactLat, exactLng);

    return {
      id: row.id,
      lat,
      lng,
      price: row.price.toString(),
      purpose: row.purpose,
      property_type: row.property_type,
      title: row.title,
      primary_image_url: row.media[0]?.watermarked_url ?? null,
      show_map: row.show_map,
    };
  });

  return { pins, listings, total };
}

/**
 * The smart search's map (flag `v2_smart_search`): the viewport is tested in SQL against the coordinates `mobile_listings` lets out (the
 * blurred point when the lister hid the pin), up to 300 pins, and the cards are those same listings in the same order.
 */
async function getSmartMapView(bounds: { sw: LatLng; ne: LatLng }, filters: SearchFilters): Promise<MapViewResult> {
  const r = await smartMap(prisma, filters as SearchQuery, bounds);
  const listings = await cardsFor(prisma, r.pins.map((p) => p.id));
  const cover = new Map(listings.map((c) => [c.id, c.primary_image_url]));
  const pins: MapPin[] = r.pins
    .filter((p) => cover.has(p.id))
    .map((p) => ({
      id: p.id,
      lat: p.lat,
      lng: p.lng,
      price: p.price,
      purpose: p.purpose,
      property_type: p.property_type,
      title: p.title,
      primary_image_url: cover.get(p.id) ?? null,
      show_map: p.show_map,
    }));
  return { pins, listings, total: r.total, interpretation: toInterpretationResult(r.interpretation) };
}
