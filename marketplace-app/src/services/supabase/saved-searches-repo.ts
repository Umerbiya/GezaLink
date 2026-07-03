import { supabase } from '@/lib/supabase';
import type { SavedSearch, SearchFilters } from '@/types/search';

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

function rowToSavedSearch(row: SavedSearchRow): SavedSearch {
  const f = (row.filters ?? {}) as Partial<SearchFilters> & { notify?: boolean };
  return {
    id: row.id,
    name: row.name,
    filters: {
      text: typeof f.text === 'string' ? f.text : '',
      types: Array.isArray(f.types) ? f.types : [],
    },
    notify: f.notify ?? true,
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
