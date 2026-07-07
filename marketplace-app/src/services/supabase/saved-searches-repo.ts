import { supabase } from '@/lib/supabase';
import type { PropertyType } from '@/types/property';
import type { ListingPurpose, SavedSearch, SearchFilters } from '@/types/search';

/**
 * Supabase-backed saved searches (table `saved_searches`, RLS scoped to auth.uid()).
 * The `notify` flag is folded into the `filters` jsonb since the table has no
 * dedicated column (project.md §4.6 / §4.7).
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
  const notify = (row.filters as { notify?: unknown } | null)?.notify;
  return {
    id: row.id,
    name: row.name,
    filters: parseStoredFilters(row.filters),
    notify: typeof notify === 'boolean' ? notify : true,
    lastNotifiedAt: row.last_notified_at ? Date.parse(row.last_notified_at) : null,
    createdAt: row.created_at ? Date.parse(row.created_at) : Date.now(),
  };
}

export async function fetchServerSavedSearches(): Promise<SavedSearch[]> {
  const { data, error } = await supabase
    .from('saved_searches')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return ((data as SavedSearchRow[]) ?? []).map(rowToSavedSearch);
}

export async function insertServerSavedSearch(
  profileId: string,
  name: string,
  filters: SearchFilters,
  notify: boolean,
): Promise<SavedSearch> {
  const { data, error } = await supabase
    .from('saved_searches')
    .insert({ profile_id: profileId, name, filters: { ...filters, notify } })
    .select()
    .single();
  if (error) throw error;
  return rowToSavedSearch(data as SavedSearchRow);
}

export async function updateServerSavedSearchNotify(
  id: string,
  filters: SearchFilters,
  notify: boolean,
): Promise<void> {
  const { error } = await supabase
    .from('saved_searches')
    .update({ filters: { ...filters, notify } })
    .eq('id', id);
  if (error) throw error;
}

export async function deleteServerSavedSearch(id: string): Promise<void> {
  const { error } = await supabase.from('saved_searches').delete().eq('id', id);
  if (error) throw error;
}
