/**
 * Check `duplicate_listing` (spec §2): the same owner, the same sub-city and type, a price within 2 %, and a title more than
 * 0.8 similar to another of their listings. `warn` only. `facts.ts` selects the candidates (sub-city, type, price, live or in
 * review, not this listing); the title comparison is here.
 *
 * Similarity is `1 - editDistance / longerLength` on normalised titles (case, accents, punctuation and spacing removed), so
 * "2 Bedroom Apartment in Bole" and "2 bedroom apartment, Bole!" are 1.0 and an unrelated title is far below 0.8.
 */

import type { CheckOutcome, ListingSnapshot, SiblingListing } from './types';

export const TITLE_SIMILARITY_ABOVE = 0.8;

/** Lowercase, NFKC, letters and digits only, single spaces. Amharic letters survive (`\p{L}`). */
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/** 0..1. Two empty titles are not "similar": there is nothing to compare. */
export function titleSimilarity(a: string, b: string): number {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  const longer = Math.max(x.length, y.length);
  if (longer === 0) return 0;
  return 1 - editDistance(x, y) / longer;
}

export function checkDuplicateListing(listing: ListingSnapshot, siblings: readonly SiblingListing[]): CheckOutcome {
  const matches = siblings
    .map((s) => ({ listing_id: s.id, title: s.title, price: s.price, similarity: Math.round(titleSimilarity(listing.title, s.title) * 100) / 100 }))
    .filter((m) => m.similarity > TITLE_SIMILARITY_ABOVE);
  return matches.length > 0 ? { status: 'warn', details: { matches } } : { status: 'pass', details: {} };
}
