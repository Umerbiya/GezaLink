// A customer's property requirement ("request") — what they are looking for, the advisor who
// owns it, and how far it has got. Mirrors `property_requirements` as returned by the
// `get_my_requirements` RPC (db/2026-10-03-customer-requirements.sql).

/** `property_requirements.status`. `new`…`paused` are open; the rest are terminal. */
export type RequirementStatus =
  | 'new'
  | 'qualifying'
  | 'active'
  | 'paused'
  | 'fulfilled'
  | 'cancelled'
  | 'expired';

export type RequirementPurpose = 'rent' | 'sale';

export interface RequirementArea {
  id: string;
  name: string;
}

/** The requirement's current advisor — the one authoritative owner. */
export interface RequirementAdvisor {
  id: string;
  name: string | null;
  phone: string | null;
  avatarUrl: string | null;
}

export interface Requirement {
  id: string;
  status: RequirementStatus;
  /** Null until qualified (an automated entry point can create a requirement before it is known). */
  purpose: RequirementPurpose | null;
  propertyTypes: string[];
  cityName: string;
  /** ETB as decimal strings — money never round-trips through a JS `number`. */
  budgetMin: string | null;
  budgetMax: string | null;
  bedroomsMin: number | null;
  areas: RequirementArea[];
  createdAt: string;
  updatedAt: string;
  advisor: RequirementAdvisor | null;
  openShowings: number;
  totalShowings: number;
  openOffers: number;
  totalOffers: number;
  /** Places on the requirement's shortlist (suggested or marked interested). */
  shortlistedListings: number;
}
