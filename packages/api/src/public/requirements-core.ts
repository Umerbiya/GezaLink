/**
 * Pure, client-safe core for the customer's "My property requests" screen: the row
 * shape `get_my_requirements()` returns, the one-line summary of what they asked
 * for, and the bucket a status falls in. No `'use server'`, no Next imports, so
 * `requirements-core.test.ts` runs without a database and the list component can
 * import it.
 *
 * The summary is built from structured fields, never by concatenating translated
 * fragments (word order differs between en and am): `summarizeRequirement` returns
 * the *parts*, and the component formats each through the message catalog.
 */

export type RequirementStatus =
  | 'new'
  | 'qualifying'
  | 'active'
  | 'paused'
  | 'fulfilled'
  | 'cancelled'
  | 'expired';

export type RequirementCloseReason =
  | 'found_elsewhere'
  | 'budget_mismatch'
  | 'no_longer_looking'
  | 'could_not_contact'
  | 'customer_cancelled'
  | 'merged'
  | 'other';

export interface RequirementAdvisor {
  id: string;
  name: string;
  phone: string | null;
  avatarUrl: string | null;
}

export interface MyRequirement {
  id: string;
  status: RequirementStatus;
  purpose: 'sale' | 'rent' | null;
  propertyTypes: string[];
  cityName: string;
  /** ETB as decimal strings — money never round-trips through a JS number. */
  budgetMin: string | null;
  budgetMax: string | null;
  bedroomsMin: number | null;
  bathroomsMin: number | null;
  areas: { id: string; name: string }[];
  moveInFrom: string | null;
  moveInTo: string | null;
  occupantCount: number | null;
  notes: string | null;
  closeReason: RequirementCloseReason | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  advisor: RequirementAdvisor | null;
  openShowings: number;
  totalShowings: number;
  openOffers: number;
  totalOffers: number;
  shortlistedListings: number;
}

/** The raw `get_my_requirements()` row (snake_case, as the RPC writes it). */
export interface MyRequirementRow {
  id: string;
  status: RequirementStatus;
  purpose: 'sale' | 'rent' | null;
  property_types: string[] | null;
  city_name: string;
  budget_min: string | null;
  budget_max: string | null;
  bedrooms_min: number | null;
  bathrooms_min: number | null;
  areas: { id: string; name: string }[] | null;
  move_in_from: string | null;
  move_in_to: string | null;
  occupant_count: number | null;
  notes: string | null;
  close_reason: RequirementCloseReason | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  advisor: { id: string; name: string; phone: string | null; avatar_url: string | null } | null;
  open_showings: number;
  total_showings: number;
  open_offers: number;
  total_offers: number;
  shortlisted_listings: number;
}

export function mapMyRequirement(r: MyRequirementRow): MyRequirement {
  return {
    id: r.id,
    status: r.status,
    purpose: r.purpose,
    propertyTypes: r.property_types ?? [],
    cityName: r.city_name,
    budgetMin: r.budget_min,
    budgetMax: r.budget_max,
    bedroomsMin: r.bedrooms_min,
    bathroomsMin: r.bathrooms_min,
    areas: r.areas ?? [],
    moveInFrom: r.move_in_from,
    moveInTo: r.move_in_to,
    occupantCount: r.occupant_count,
    notes: r.notes,
    closeReason: r.close_reason,
    closedAt: r.closed_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    advisor: r.advisor
      ? { id: r.advisor.id, name: r.advisor.name, phone: r.advisor.phone, avatarUrl: r.advisor.avatar_url }
      : null,
    openShowings: r.open_showings,
    totalShowings: r.total_showings,
    openOffers: r.open_offers,
    totalOffers: r.total_offers,
    shortlistedListings: r.shortlisted_listings,
  };
}

/** A requirement the customer can still close. Mirrors `cancel_my_requirement`'s guard. */
export function isRequirementOpen(status: RequirementStatus): boolean {
  return status !== 'fulfilled' && status !== 'cancelled' && status !== 'expired';
}

/**
 * "In progress" (we are working on it) vs "closed" (history). `new` and `qualifying`
 * are ours to work — the customer is waiting to hear from an advisor.
 */
export function requirementBucket(status: RequirementStatus): 'open' | 'closed' {
  return isRequirementOpen(status) ? 'open' : 'closed';
}

/** Open first (most recently touched first), then closed. */
export function sortRequirements(rows: MyRequirement[]): MyRequirement[] {
  return [...rows].sort((a, b) => {
    const bucket = Number(requirementBucket(a.status) === 'closed') - Number(requirementBucket(b.status) === 'closed');
    if (bucket !== 0) return bucket;
    return b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id);
  });
}

export interface RequirementSummaryParts {
  purpose: 'sale' | 'rent' | null;
  /** First property type, if exactly one was asked for; otherwise null. */
  propertyType: string | null;
  bedrooms: number | null;
  /** Area names (sub-cities), or the city when none were chosen. */
  places: string[];
  budget: { min: string | null; max: string | null } | null;
}

export function summarizeRequirement(r: MyRequirement): RequirementSummaryParts {
  const budget = r.budgetMin || r.budgetMax ? { min: r.budgetMin, max: r.budgetMax } : null;
  return {
    purpose: r.purpose,
    propertyType: r.propertyTypes.length === 1 ? r.propertyTypes[0] : null,
    bedrooms: r.bedroomsMin,
    places: r.areas.length > 0 ? r.areas.map((a) => a.name) : r.cityName ? [r.cityName] : [],
    budget,
  };
}
