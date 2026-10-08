import { apiClient } from '@/lib/api';
import { getDeviceId } from '@/lib/device-id';
import type { SearchFilters } from '@/types/search';

/**
 * Find-Me-Property submission.
 *
 * The customer couldn't find it themselves and is asking us to look. Submits a
 * structured brief through the `create_find_me_request` RPC, which records the customer
 * and opens a NEW requirement for it (a find-me is an explicit brief, never merged into an
 * existing one), then lands in intake's inbox for an advisor to be assigned. The new
 * requirement is what "My requests" lists.
 *
 * WHY THE MAPPING LIVES HERE and not in a shared package: this app cannot import
 * @Gezalink/api (CLAUDE.md), and more importantly the two clients genuinely store
 * DIFFERENT filter shapes in the same `saved_searches.filters` jsonb — this app
 * writes text/types/priceMin/minBeds/subcity, the portal writes
 * q/property_type/min_price/bedrooms/sub_city_id. §10's instruction is to extract
 * the requirement into typed columns AT WRITE TIME precisely so the call center
 * never has to parse that blob; each client therefore maps its own shape, and only
 * the column contract is shared. The portal half is
 * packages/api/src/find-me-requirement.ts.
 */

export interface FindMeRequestInput {
  /** Phone, WhatsApp or Telegram — required (`contact_required`), this is how GezaLink reaches back. */
  contact: string;
  name?: string;
  occupantCount?: number;
  /** ISO yyyy-mm-dd. */
  moveInFrom?: string;
  moveInTo?: string;
  notes?: string;
  savedSearchId?: string;
}

export interface FindMeRequestResult {
  ok: boolean;
  /** The new requirement's id. */
  requirementId?: string;
  /** Friendly copy when the request was NOT recorded. */
  error?: string;
}

/** Server error codes (RAISE messages) → friendly copy, same shape as services/contact.ts. */
const ERROR_MESSAGES: Record<string, string> = {
  contact_required: 'Add a phone number so our team can reach you.',
  sub_city_required: 'Choose a sub-city for your search so we know where to look.',
  rate_limited: 'Too many requests. Please wait a bit and try again.',
};

interface CreateFindMeRpcResult {
  /** The requirement id under both names: `request_id` is kept for old builds. */
  requirement_id?: string;
  request_id?: string;
}

export async function submitFindMeRequest(
  filters: SearchFilters,
  input: FindMeRequestInput,
): Promise<FindMeRequestResult> {
  // Swap an inverted band rather than sending a brief that can never match —
  // the same tolerance the portal mapper and the RPC apply.
  let priceMin = filters.priceMin;
  let priceMax = filters.priceMax;
  if (priceMin != null && priceMax != null && priceMin > priceMax) {
    [priceMin, priceMax] = [priceMax, priceMin];
  }
  let areaMin = filters.areaMin;
  let areaMax = filters.areaMax;
  if (areaMin != null && areaMax != null && areaMin > areaMax) {
    [areaMin, areaMax] = [areaMax, areaMin];
  }

  const { data, error } = await apiClient.call<CreateFindMeRpcResult>('create_find_me_request', {
    p_contact: input.contact,
    p_name: input.name ?? null,
    p_purpose: filters.purpose ?? null,
    p_property_types: filters.types.length ? filters.types : null,
    // This app holds the sub-city as a NAME; the RPC resolves it (and drops an
    // unrecognised one rather than failing the brief).
    p_sub_city_name: filters.subcity ?? null,
    p_budget_min: priceMin ?? null,
    p_budget_max: priceMax ?? null,
    p_bedrooms_min: filters.minBeds ?? null,
    p_bathrooms_min: filters.minBaths ?? null,
    p_area_min: areaMin ?? null,
    p_area_max: areaMax ?? null,
    p_move_in_from: input.moveInFrom ?? null,
    p_move_in_to: input.moveInTo ?? null,
    p_occupant_count: input.occupantCount ?? null,
    // The free-text search string is NOT a requirement column — the customer's own
    // words belong in notes, which the form collects, so the agent reads intent
    // rather than a query string.
    p_notes: input.notes ?? null,
    p_saved_search_id: input.savedSearchId ?? null,
    p_device_id: await getDeviceId(),
  });

  if (error) {
    return { ok: false, error: ERROR_MESSAGES[error.message] ?? 'Could not send your request. Please try again.' };
  }

  const result = data;
  return { ok: true, requirementId: result?.requirement_id ?? result?.request_id };
}
