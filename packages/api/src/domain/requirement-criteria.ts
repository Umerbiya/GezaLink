/**
 * Requirement CRITERIA shaping: a client's search-filter blob -> the typed
 * criteria columns of `property_requirements`.
 *
 * Moved here from `src/find-me-requirement.ts` by Phase 2.3 (stage-2.md §2.3
 * "Removal": `find-me-requirement.ts` -> `domain/requirement-criteria.ts`, "the
 * search-filter -> criteria extraction is kept; it is genuinely needed"). Nothing
 * about the behaviour changed — only the name and the folder, so the module sits
 * with the rest of the domain layer it serves. Its one remaining caller outside
 * this phase is `customer-cases.ts#describeRequirement`, which survives until
 * Stage 3.4.
 *
 * Client-safe pure functions (NO 'use server'), which is what lets
 * `public/inquiries.ts` use them for inline validation and lets
 * `requirement-criteria.test.ts` run without a database.
 *
 * WHY THIS EXISTS AT ALL. §10's instruction is to extract the structured fields
 * the call center needs "at that moment" — at submission — rather than parsing
 * `SavedSearch.filters` on every queue read. That JSON is declared `Json` with no
 * shape enforced anywhere, and the two clients genuinely write DIFFERENT shapes
 * into it:
 *   • portal  — q / property_type[] / min_price / max_price / bedrooms / sub_city_id
 *   • mobile  — text / types[] / priceMin / priceMax / minBeds / subcity
 * A call-center queue that parsed that blob at read time would break silently the
 * next time either client's filter shape moved, with no compile-time signal. So
 * each client maps ITS OWN shape into the shared typed columns at write time, and
 * only the column contract below is shared. This file is the portal half of that;
 * the mobile half lives in marketplace-app/src/services/find-me.ts, deliberately
 * duplicated because marketplace-app cannot import this package (CLAUDE.md).
 *
 * WHAT IS NOT HERE. Move-in window, occupant count and the customer's contact
 * details are not search filters and appear in NO filter shape — they come from
 * the find-me form itself. That is the substantive reason the feature is a form
 * rather than a "follow up on this saved search" checkbox.
 */

/** The portal's client-safe SearchFilters shape (apps/portal/lib/marketplace-types.ts). */
export interface PortalSearchFilters {
  q?: string;
  property_type?: string[];
  purpose?: string;
  sub_city_id?: string;
  min_price?: number;
  max_price?: number;
  bedrooms?: number;
  bathrooms?: number;
  min_area?: number;
  max_area?: number;
}

/** Mirrors the Prisma `PropertyType` enum without importing it into client code. */
export const PROPERTY_TYPES = ['house', 'apartment', 'condo', 'commercial', 'land'] as const;
export type RequirementPropertyType = (typeof PROPERTY_TYPES)[number];
export type RequirementPurpose = 'sale' | 'rent';

/**
 * The typed requirement, exactly the column set on `property_requests`. Every
 * field is optional: a customer may brief us with as little as "somewhere in Bole
 * under 30k", and refusing a partial brief would defeat the channel's purpose.
 */
export interface PropertyRequirement {
  purpose: RequirementPurpose | null;
  property_types: RequirementPropertyType[];
  sub_city_id: string | null;
  budget_min: number | null;
  budget_max: number | null;
  bedrooms_min: number | null;
  bathrooms_min: number | null;
  area_min: number | null;
  area_max: number | null;
}

/** Finite, non-negative numbers only; anything else becomes null rather than NaN. */
function posNum(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  return v;
}

function posInt(v: unknown): number | null {
  const n = posNum(v);
  return n === null ? null : Math.floor(n);
}

/**
 * Map the portal's search filters onto the typed requirement columns.
 *
 * Tolerant by design: this runs on a blob that may have been written by an older
 * build of either client (saved searches are long-lived and sync across devices),
 * so an unrecognised property type is dropped rather than failing the whole
 * submission. Losing one filter degrades the brief; rejecting it loses the
 * customer.
 *
 * Note `q` (free text) is deliberately NOT mapped to a column. It is a search
 * string, not a requirement, and the call center reads the customer's own words
 * from `notes` instead — which the form collects directly.
 */
export function requirementFromSearchFilters(
  filters: PortalSearchFilters | null | undefined,
): PropertyRequirement {
  const f = filters ?? {};

  const types = Array.isArray(f.property_type)
    ? f.property_type.filter((t): t is RequirementPropertyType =>
        (PROPERTY_TYPES as readonly string[]).includes(t),
      )
    : [];

  // Swap an inverted band rather than storing it: min>max matches nothing, and a
  // brief that can never match is worse than a slightly reinterpreted one.
  let budgetMin = posNum(f.min_price);
  let budgetMax = posNum(f.max_price);
  if (budgetMin !== null && budgetMax !== null && budgetMin > budgetMax) {
    [budgetMin, budgetMax] = [budgetMax, budgetMin];
  }
  let areaMin = posInt(f.min_area);
  let areaMax = posInt(f.max_area);
  if (areaMin !== null && areaMax !== null && areaMin > areaMax) {
    [areaMin, areaMax] = [areaMax, areaMin];
  }

  return {
    purpose: f.purpose === 'sale' || f.purpose === 'rent' ? f.purpose : null,
    property_types: [...new Set(types)],
    sub_city_id: typeof f.sub_city_id === 'string' && f.sub_city_id ? f.sub_city_id : null,
    budget_min: budgetMin,
    budget_max: budgetMax,
    // The search UI's "4+" convention: these are already minimums, so they map
    // straight across.
    bedrooms_min: posInt(f.bedrooms),
    bathrooms_min: posInt(f.bathrooms),
    area_min: areaMin,
    area_max: areaMax,
  };
}

/** True when the customer told us nothing to act on. */
export function requirementIsEmpty(req: PropertyRequirement): boolean {
  return (
    req.purpose === null &&
    req.property_types.length === 0 &&
    req.sub_city_id === null &&
    req.budget_min === null &&
    req.budget_max === null &&
    req.bedrooms_min === null &&
    req.bathrooms_min === null &&
    req.area_min === null &&
    req.area_max === null
  );
}

export interface DescribeRequirementContext {
  /** Resolved sub-city name; the id alone means nothing to an operator. */
  subCityName?: string | null;
  moveInFrom?: Date | string | null;
  moveInTo?: Date | string | null;
  occupantCount?: number | null;
}

function fmtDate(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/**
 * One-line human summary of a brief.
 *
 * Used for the queue row and, at match time, for `Lead.message` — so the agent who
 * later opens that lead can see what the customer actually asked for, instead of
 * the bare "Converted from…" string a Path-A lead carries.
 */
export function describeRequirement(
  req: PropertyRequirement,
  ctx: DescribeRequirementContext = {},
): string {
  const parts: string[] = [];

  if (req.purpose) parts.push(req.purpose === 'rent' ? 'For rent' : 'For sale');
  if (req.property_types.length) parts.push(req.property_types.join(', '));
  if (req.bedrooms_min != null) parts.push(`${req.bedrooms_min}+ bed`);
  if (req.bathrooms_min != null) parts.push(`${req.bathrooms_min}+ bath`);

  if (req.budget_min != null || req.budget_max != null) {
    const lo = req.budget_min != null ? req.budget_min.toLocaleString('en-US') : '0';
    const hi = req.budget_max != null ? req.budget_max.toLocaleString('en-US') : 'any';
    parts.push(`${lo}–${hi} ETB`);
  }
  if (req.area_min != null || req.area_max != null) {
    const lo = req.area_min != null ? `${req.area_min}` : '0';
    const hi = req.area_max != null ? `${req.area_max}` : 'any';
    parts.push(`${lo}–${hi} sqm`);
  }
  if (ctx.subCityName) parts.push(`in ${ctx.subCityName}`);
  if (ctx.occupantCount != null) {
    parts.push(`${ctx.occupantCount} occupant${ctx.occupantCount === 1 ? '' : 's'}`);
  }

  const from = fmtDate(ctx.moveInFrom);
  const to = fmtDate(ctx.moveInTo);
  if (from && to) parts.push(`move-in ${from} to ${to}`);
  else if (from) parts.push(`move-in from ${from}`);
  else if (to) parts.push(`move-in by ${to}`);

  return parts.length ? parts.join(' · ') : 'No specific requirements given';
}
