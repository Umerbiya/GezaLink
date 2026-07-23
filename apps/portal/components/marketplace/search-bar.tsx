'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { cn } from '@/lib/utils';

/**
 * Free-text search. Merges `q` into the current filter set and navigates to
 * `/listings`, preserving any active filters. Locale-aware via the i18n router.
 */
export function SearchBar({
  placeholder = 'Search by sub-city, neighbourhood or listing ID…',
  className,
}: {
  placeholder?: string;
  className?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(searchParams.get('q') ?? '');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const filters = parseSearchFilters(searchParams);
    const next = { ...filters, q: value.trim() || undefined };
    router.push({ pathname: '/listings', query: filtersToQuery(next) });
  };

  return (
    <form onSubmit={submit} className={cn('relative', className)} role="search">
      <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        aria-label="Search listings"
        className="h-12 w-full rounded-full border border-border bg-background pl-12 pr-28 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <button
        type="submit"
        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90"
      >
        Search
      </button>
    </form>
  );
}
