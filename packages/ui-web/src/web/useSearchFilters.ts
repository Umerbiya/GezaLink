'use client';

import { useCallback, useTransition } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { parseSearchParams, filtersToParams, countActiveFilters, PARAM } from './search-params';
import type { SearchFilters } from '@kiraylink/api/public/search';

// Re-export everything from the pure utils so consumers can use a single import path
export { parseSearchParams, filtersToParams, countActiveFilters, PARAM };
export type { SearchFilters };

// ============================================================================
// HOOK — client-side only: reads from URL, pushes updates via router
// ============================================================================

export function useSearchFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const filters = parseSearchParams(searchParams);

  const updateFilters = useCallback(
    (patch: Partial<SearchFilters>) => {
      const next: SearchFilters = { ...filters, ...patch };
      // Reset cursor on any filter change
      const params = filtersToParams(next);
      startTransition(() => {
        router.push(`${pathname}?${params.toString()}`);
      });
    },
    [filters, pathname, router]
  );

  const resetFilters = useCallback(() => {
    startTransition(() => {
      router.push(pathname);
    });
  }, [pathname, router]);

  const activeFilterCount = countActiveFilters(filters);

  return {
    filters,
    updateFilters,
    resetFilters,
    isPending,
    activeFilterCount,
    searchParams,
  };
}
