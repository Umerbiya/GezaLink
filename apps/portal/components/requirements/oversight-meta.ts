/**
 * Pure helpers for the management requirements list (stage-3.md Phase 3.6).
 * No React and no `'use server'`, so the page (which parses the URL) and the
 * client component (which writes it) agree on one set of query keys.
 */
import { isOversightStatusFilter, type OversightFilters } from '@Gezalink/api/domain/oversight-filters';
import { describeError } from '@/components/intake/intake-meta';

export const OVERSIGHT_PARAM_KEYS = ['status', 'city', 'subCity', 'advisor', 'minAge', 'needsReassignment', 'unassigned'] as const;

type Params = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `searchParams` → domain filters. Anything malformed is dropped rather than
 * rejected: a stale bookmark shows the unfiltered list, never an error. Ids are
 * UUID-checked here because they reach a `uuid` column, where a bad value throws.
 */
export function parseOversightParams(params: Params): OversightFilters {
  const status = first(params.status);
  const city = first(params.city);
  const subCity = first(params.subCity);
  const advisor = first(params.advisor);
  const minAge = Number(first(params.minAge));
  return {
    status: isOversightStatusFilter(status) ? status : null,
    cityId: city && UUID.test(city) ? city : null,
    subCityId: subCity && UUID.test(subCity) ? subCity : null,
    advisorId: advisor && UUID.test(advisor) ? advisor : null,
    minAgeDays: Number.isFinite(minAge) && minAge > 0 ? Math.min(Math.floor(minAge), 3650) : null,
    needsReassignment: first(params.needsReassignment) === '1',
    unassigned: first(params.unassigned) === '1',
  };
}

/** The inverse: only non-default values, so a clean URL means the default list. */
export function oversightQuery(f: {
  status?: string | null;
  cityId?: string | null;
  subCityId?: string | null;
  advisorId?: string | null;
  minAgeDays?: number | null;
  needsReassignment?: boolean;
  unassigned?: boolean;
}): string {
  const q = new URLSearchParams();
  if (f.status && f.status !== 'open') q.set('status', f.status);
  if (f.cityId) q.set('city', f.cityId);
  if (f.subCityId) q.set('subCity', f.subCityId);
  if (f.advisorId) q.set('advisor', f.advisorId);
  if (f.minAgeDays) q.set('minAge', String(f.minAgeDays));
  if (f.needsReassignment) q.set('needsReassignment', '1');
  if (f.unassigned) q.set('unassigned', '1');
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** Codes a bulk reassign can return that the shared copy map does not cover. */
const EXTRA_OUTCOME_COPY: Record<string, string> = {
  advisor_unchanged: 'Already with that advisor.',
  FORBIDDEN: 'You are not allowed to reassign this one.',
};

/** What a per-row outcome code means to a person. Unknown codes pass through verbatim. */
export function describeOutcome(code: string | null): string {
  if (!code) return '';
  return EXTRA_OUTCOME_COPY[code] ?? describeError({ code, message: code });
}
