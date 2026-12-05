import { savedSearchAlerts } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';
import type { PropertyType } from '@/types/property';
import type { AlertFrequency, ListingPurpose, SavedSearch, SearchFilters } from '@/types/search';

/**
 * Saved searches via `GET|POST|PATCH|DELETE /v1/saved-searches[/:id]`
 * (`apps/api/src/routes/v1/direct-reads.ts`). The `notify` flag is folded into
 * the `filters` jsonb since the table has no dedicated column (project.md
 * §4.6 / §4.7) — the server passes `filters` through unvalidated for exactly
 * this reason, so the shape below (`{ ...filters, notify }`) is unchanged from
 * the Supabase implementation.
 */

interface SavedSearchRow {
  id: string;
  name: string;
  filters: unknown;
  last_notified_at: string | null;
  created_at: string;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && !Number.isNaN(v) ? v : undefined);

/**
 * Rebuild the full SearchFilters set from the stored jsonb. This MUST preserve
 * every field the search screen and backend matcher understand — dropping any
 * (as an earlier version did) both hides the saved constraints in the UI and,
 * because `notify` is written back into this same object, permanently wipes them
 * from the row on the next toggle.
 */
function parseStoredFilters(raw: unknown): SearchFilters {
  const f = (raw ?? {}) as Record<string, unknown>;
  return {
    text: typeof f.text === 'string' ? f.text : '',
    types: Array.isArray(f.types) ? (f.types as PropertyType[]) : [],
    purpose: f.purpose === 'rent' || f.purpose === 'sale' ? (f.purpose as ListingPurpose) : undefined,
    priceMin: num(f.priceMin),
    priceMax: num(f.priceMax),
    areaMin: num(f.areaMin),
    areaMax: num(f.areaMax),
    minBeds: num(f.minBeds),
    minBaths: num(f.minBaths),
    subcity: typeof f.subcity === 'string' && f.subcity ? f.subcity : undefined,
  };
}

function rowToSavedSearch(row: SavedSearchRow): SavedSearch {
  const frequency = savedSearchAlerts.alertFrequencyOf(row.filters);
  return {
    id: row.id,
    name: row.name,
    filters: parseStoredFilters(row.filters),
    notify: frequency !== 'off',
    frequency,
    lastNotifiedAt: row.last_notified_at ? Date.parse(row.last_notified_at) : null,
    createdAt: row.created_at ? Date.parse(row.created_at) : Date.now(),
  };
}

export async function fetchServerSavedSearches(): Promise<SavedSearch[]> {
  const { data, error } = await apiClient.request<SavedSearchRow[]>('GET', '/saved-searches');
  if (error) throw error;
  return (data ?? []).map(rowToSavedSearch);
}

/** `profileId` is kept as a parameter (unchanged signature) but unused — the
 * server derives the owner from the session on `POST /saved-searches`. */
export async function insertServerSavedSearch(
  _profileId: string,
  name: string,
  filters: SearchFilters,
  frequency: AlertFrequency,
): Promise<SavedSearch> {
  const { data, error } = await apiClient.request<SavedSearchRow>('POST', '/saved-searches', {
    name,
    filters: savedSearchAlerts.withAlertFrequency(filters, frequency),
  });
  if (error) throw error;
  return rowToSavedSearch(data as SavedSearchRow);
}

/** Writes both keys (`notify` and `alert_frequency`), so a toggle never drops the frequency the web set (S6.3 deviation 2). */
export async function updateServerSavedSearchFrequency(
  id: string,
  filters: SearchFilters,
  frequency: AlertFrequency,
): Promise<void> {
  const { error } = await apiClient.request('PATCH', `/saved-searches/${id}`, {
    filters: savedSearchAlerts.withAlertFrequency(filters, frequency),
  });
  if (error) throw error;
}

export async function deleteServerSavedSearch(id: string): Promise<void> {
  const { error } = await apiClient.request('DELETE', `/saved-searches/${id}`);
  if (error) throw error;
}
