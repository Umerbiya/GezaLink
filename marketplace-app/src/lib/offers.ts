import { offers as rules } from '@Gezalink/api-client';

import type { OfferView } from '@/services/api/offers-repo';

/**
 * The pure side of the offer screens (S5.2). The amount band and the draft rules are the ones the server and the web composer apply
 * (`packages/api-client/src/shared/offers.ts`, a copy of `@Gezalink/core-sdk/offers` held equal by a fixture); the buttons a card shows are
 * the server's own answer (`offer.can`), never worked out here.
 */

export const { offerAmountBand, isOfferAmountInBand, validateOfferDraft, OFFER_LIMITS } = rules;
/** The same check under the name the cards use: is `amount` inside the band of a listing at `price`? */
export const isOfferAmountInBandFor = (price: number, amount: number): boolean => rules.isOfferAmountInBand(price, amount);
export type OfferStatus = OfferView['status'];

export const OPEN_STATUSES: readonly OfferStatus[] = ['pending', 'countered'];

export const isOpen = (status: OfferStatus): boolean => OPEN_STATUSES.includes(status);

export type OfferTone = 'info' | 'success' | 'neutral' | 'danger';

export const STATUS_TONE: Record<OfferStatus, OfferTone> = {
  pending: 'info',
  countered: 'info',
  accepted: 'success',
  declined: 'danger',
  withdrawn: 'neutral',
  expired: 'neutral',
  rescinded: 'neutral',
};

/** The Tailwind classes of a status chip: background and text. */
export const TONE_CLASSES: Record<OfferTone, { bg: string; text: string }> = {
  info: { bg: 'bg-gold-bg', text: 'text-gold-text' },
  success: { bg: 'bg-brand-tint', text: 'text-brand-dark' },
  neutral: { bg: 'bg-card-border', text: 'text-ink-secondary' },
  danger: { bg: 'bg-danger-bg', text: 'text-danger' },
};

/** `'12000.00'` -> `12,000`, `'1150.50'` -> `1,150.50`. */
export function etb(amount: string): string {
  const [whole = '0', frac = '00'] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === '00' ? grouped : `${grouped}.${frac}`;
}

/** Today in Addis Ababa as `YYYY-MM-DD` (the draft rule's `today`). */
export function todayInAddis(now: Date = new Date()): string {
  const addis = new Date(now.getTime() + 3 * 3_600_000);
  return addis.toISOString().slice(0, 10);
}

/** Groups the offers on a lister's listings by listing, keeping the order of first appearance (the most recently moved listing first). */
export function groupByListing(items: OfferView[]): { listing: OfferView['listing']; offers: OfferView[] }[] {
  const map = new Map<string, { listing: OfferView['listing']; offers: OfferView[] }>();
  for (const o of items) {
    const g = map.get(o.listing.id) ?? { listing: o.listing, offers: [] };
    g.offers.push(o);
    map.set(o.listing.id, g);
  }
  return [...map.values()];
}
