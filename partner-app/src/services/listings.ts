import type { BrokerListing, ListingFormValues } from '@/types';
import { rpc } from './rpc';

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
      price: Number(values.price),
      is_negotiable: values.is_negotiable,
      subcity_id: values.subcity_id,
      woreda: values.woreda.trim() || null,
      description: values.description.trim() || null,
      bedrooms: values.bedrooms ? Number(values.bedrooms) : 0,
      bathrooms: values.bathrooms ? Number(values.bathrooms) : 0,
      area_sqm: values.area_sqm ? Number(values.area_sqm) : null,
      floor: values.floor ? Number(values.floor) : 0,
      amenities: values.amenities,
      images: values.images,
      construction_status: values.construction_status,
      lat: values.lat ?? null,
      lng: values.lng ?? null,
    },
  });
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
