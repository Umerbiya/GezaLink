/**
 * Pure helpers for the offers queue page (stage-3.md Phase 3.6). No React, no
 * `'use server'`: the server page parses the URL with these and the client
 * component writes it with them.
 */
import type { OfferQueueFilter } from '@Gezalink/api/domain/offers';

/**
 * `domain/offers.ts#OFFER_QUEUE_FILTERS`, restated: that module imports the database
 * client and so cannot reach a client bundle. `offers-queue-meta.test.ts` fails if the
 * two lists ever differ.
 */
export const QUEUE_FILTERS = ['awaiting_customer', 'awaiting_property', 'ghost', 'accepted', 'closed'] as const satisfies readonly OfferQueueFilter[];

/** "Open" is the four filters a person still has to act on; it is not a domain filter. */
export const OPEN_VIEW = 'open';
export type OffersView = typeof OPEN_VIEW | OfferQueueFilter;

/** The filters merged into the default view — everything except `closed`. */
export const OPEN_VIEW_FILTERS: readonly OfferQueueFilter[] = ['awaiting_customer', 'awaiting_property', 'ghost', 'accepted'];

export const OFFERS_VIEWS: readonly OffersView[] = [OPEN_VIEW, ...QUEUE_FILTERS];

export const OFFERS_VIEW_LABEL: Record<OffersView, string> = {
  open: 'Open',
  awaiting_customer: 'Awaiting customer',
  awaiting_property: 'Awaiting property',
  ghost: 'Ghost',
  accepted: 'Accepted',
  closed: 'Closed',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export interface OffersParams {
  view: OffersView;
  cityId: string | null;
  subCityId: string | null;
  advisorId: string | null;
}

/** `searchParams` → a view and a scope. Malformed values fall back to the default; ids are UUID-checked. */
export function parseOffersParams(params: Record<string, string | string[] | undefined>, allowed: readonly OffersView[] = OFFERS_VIEWS): OffersParams {
  const view = first(params.view);
  const id = (k: string) => {
    const v = first(params[k]);
    return v && UUID.test(v) ? v : null;
  };
  return {
    view: (allowed as readonly string[]).includes(view as string) ? (view as OffersView) : allowed[0],
    cityId: id('city'),
    subCityId: id('subCity'),
    advisorId: id('advisor'),
  };
}

export function offersQuery(p: Partial<OffersParams>): string {
  const q = new URLSearchParams();
  if (p.view && p.view !== OPEN_VIEW) q.set('view', p.view);
  if (p.cityId) q.set('city', p.cityId);
  if (p.subCityId) q.set('subCity', p.subCityId);
  if (p.advisorId) q.set('advisor', p.advisorId);
  const s = q.toString();
  return s ? `?${s}` : '';
}
