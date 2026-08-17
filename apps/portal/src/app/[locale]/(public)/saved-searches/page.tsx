'use client';

import { Search, Trash2 } from 'lucide-react';
import { useSavedSearchesStore } from '@/stores/saved-searches';
import { useAuthStore } from '@/stores/auth';
import { filtersToQuery } from '@/lib/search-params';
import { Link } from '@/i18n/navigation';

export default function SavedSearchesPage() {
  const hydrated = useSavedSearchesStore((s) => s.hydrated);
  const serverMode = useSavedSearchesStore((s) => s.serverMode);
  const items = useSavedSearchesStore((s) => s.items);
  const remove = useSavedSearchesStore((s) => s.remove);
  const userId = useAuthStore((s) => s.userId);

  // A logged-in user's searches live in the DB and only reach the store once the
  // sync orchestrator flips it into server mode. Until then, show a loading state
  // instead of the "no saved searches" empty state to avoid a false-empty flash.
  const loading = !hydrated || (Boolean(userId) && !serverMode);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-bold tracking-tight">Saved Searches</h1>

      <div className="mt-6">
        {loading ? (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-4 w-40 animate-pulse rounded bg-muted" />
                  <div className="h-3 w-24 animate-pulse rounded bg-muted" />
                </div>
              </li>
            ))}
          </ul>
        ) : items.length === 0 ? (
          <div className="grid place-items-center rounded-xl border border-dashed border-border py-16 text-center">
            <Search className="size-10 text-muted-foreground" />
            <p className="mt-4 text-lg font-medium">No saved searches yet</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              Save a search from the listings page to get back to it in one tap.
            </p>
            <Link href="/listings" className="mt-4 text-sm font-medium text-primary hover:underline">
              Start searching
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {items.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 p-4">
                <Link
                  href={{ pathname: '/listings', query: filtersToQuery(s.filters) }}
                  className="min-w-0 flex-1"
                >
                  <p className="truncate font-medium">{s.name}</p>
                  <p className="text-xs text-muted-foreground">
                    Saved {new Date(s.createdAt).toLocaleDateString()}
                  </p>
                </Link>
                <button
                  type="button"
                  aria-label="Delete saved search"
                  onClick={() => remove(s.id)}
                  className="grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
