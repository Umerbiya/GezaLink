import { apiClient } from '@/lib/api';
import type { Requirement, RequirementAdvisor, RequirementArea, RequirementPurpose, RequirementStatus } from '@/types/requirement';

/**
 * The customer's requirements ("My requests"), via the consumer RPCs in
 * db/2026-10-03-customer-requirements.sql. Both resolve the caller through
 * `_actor_customer()`, so a signed-in profile with no customer record yet gets
 * `not_a_customer` rather than an empty list that reads as "nothing yet".
 */

export interface RequirementRow {
  id: string;
  status: RequirementStatus;
  purpose: RequirementPurpose | null;
  property_types: string[] | null;
  city_name: string;
  budget_min: string | null;
  budget_max: string | null;
  bedrooms_min: number | null;
  areas: RequirementArea[] | null;
  created_at: string;
  updated_at: string;
  advisor: { id: string; name: string | null; phone: string | null; avatar_url: string | null } | null;
  open_showings: number;
  total_showings: number;
  open_offers: number;
  total_offers: number;
  shortlisted_listings: number;
}

function toAdvisor(a: RequirementRow['advisor']): RequirementAdvisor | null {
  return a ? { id: a.id, name: a.name ?? null, phone: a.phone ?? null, avatarUrl: a.avatar_url ?? null } : null;
}

/** Exported for the shape test: this is the one place a server row becomes a `Requirement`. */
export function mapRequirementRow(r: RequirementRow): Requirement {
  return {
    id: r.id,
    status: r.status,
    purpose: r.purpose ?? null,
    propertyTypes: r.property_types ?? [],
    cityName: r.city_name,
    budgetMin: r.budget_min ?? null,
    budgetMax: r.budget_max ?? null,
    bedroomsMin: r.bedrooms_min ?? null,
    areas: r.areas ?? [],
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    advisor: toAdvisor(r.advisor),
    openShowings: r.open_showings ?? 0,
    totalShowings: r.total_showings ?? 0,
    openOffers: r.open_offers ?? 0,
    totalOffers: r.total_offers ?? 0,
    shortlistedListings: r.shortlisted_listings ?? 0,
  };
}

export async function fetchMyRequirements(): Promise<Requirement[]> {
  const { data, error } = await apiClient.call<RequirementRow[]>('get_my_requirements');
  if (error) throw error;
  return (data ?? []).map(mapRequirementRow);
}

/**
 * Cancels the customer's own requirement. The server cascades: its open offers and
 * viewings are cancelled and the advisor is told. A requirement that is already
 * fulfilled / cancelled / expired raises `requirement_not_active`.
 */
export async function cancelMyRequirement(requirementId: string): Promise<void> {
  const { error } = await apiClient.call('cancel_my_requirement', { p_requirement_id: requirementId });
  if (error) throw error;
}
