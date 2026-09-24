import type { BrokerListing, ListingFormValues } from '@/types';
import { toMoneyPayload } from '@/lib/money';
import { rpc } from './rpc';

/** Split a comma-separated facility-name field into a trimmed, blank-free list. */
function splitNames(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function listBrokerListings(status?: string) {
  return rpc<BrokerListing[]>('list_broker_listings', { p_status: status ?? null });
}

export function getBrokerListing(id: string) {
  return rpc<BrokerListing>('get_broker_listing', { p_id: id });
}

export function upsertBrokerListing(id: string | null, values: ListingFormValues) {
  return rpc<{ id: string; status: string }>('upsert_broker_listing', {
    p_id: id,
    p_payload: {
      title: values.title.trim(),
      property_type: values.property_type,
      purpose: values.purpose,
      // ETB decimal strings, never JS doubles (audit B1).
      price: toMoneyPayload(values.price),
      is_negotiable: values.is_negotiable,
      subcity_id: values.subcity_id,
      woreda: values.woreda.trim() || null,
      description: values.description.trim() || null,
      bedrooms: values.bedrooms ? Number(values.bedrooms) : 0,
      bathrooms: values.bathrooms ? Number(values.bathrooms) : 0,
      kitchens: values.kitchens ? Number(values.kitchens) : null,
      area_sqm: values.area_sqm ? Number(values.area_sqm) : null,
      floor: values.floor ? Number(values.floor) : 0,
      nearby_schools: splitNames(values.nearby_schools),
      nearby_hospitals: splitNames(values.nearby_hospitals),
      nearby_markets: splitNames(values.nearby_markets),
      amenities: values.amenities,
      images: values.images,
      construction_status: values.construction_status,
      lat: values.lat ?? null,
      lng: values.lng ?? null,
      deal_price: toMoneyPayload(values.deal_price),
      deal_expires_at: values.deal_expires_at,
    },
  });
}

/** One-tap "End deal now" — clears deal_price/deal_expires_at without resubmitting the form. */
export function clearBrokerDeal(id: string) {
  return rpc<null>('clear_broker_deal', { p_id: id });
}

/** Manual, broker-initiated status change (pr-broker §7.5). */
export function setListingStatus(id: string, status: string) {
  return rpc<{ id: string; status: string }>('set_broker_listing_status', {
    p_id: id,
    p_status: status,
  });
}

/** Soft-delete / archive a listing the broker owns (pr-broker Part 13). */
export function deleteBrokerListing(id: string) {
  return rpc<{ id: string; deleted: boolean }>('delete_broker_listing', { p_id: id });
}

/** Reset the 30/60-day renewal clock and clear demotion on an active listing. */
export function renewBrokerListing(id: string) {
  return rpc<{ id: string; renewed: boolean }>('renew_broker_listing', { p_id: id });
}
