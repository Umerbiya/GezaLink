'use client';

import { Suspense, useState } from 'react';
import { PurposeTabs, type PurposeTabValue } from '@/components/marketplace/purpose-tabs';
import { SearchBar } from '@/components/marketplace/search-bar';
import type { SearchHint } from '@/components/marketplace/rotating-hint';
import { Skeleton } from '@/components/ui/skeleton';
import type { SearchPurpose } from '@/lib/marketplace-types';

/**
 * The home hero's search: Buy · Rent tabs above the (suggesting) search box. The purpose lives in
 * local state here, since the home page has no query string yet; it rides along into the
 * `/listings` URL when the visitor searches. Buy is preselected: the tab pair has no "All".
 *
 * `SearchBar` reads `?q` through `useSearchParams`, so it sits in a Suspense boundary and the home
 * page can stay statically rendered.
 *
 * `hints` are the rotating example searches, one set per tab, so Rent shows rentals and Buy sales.
 */
export type HeroSearchHints = Record<SearchPurpose, readonly SearchHint[]>;

export function HeroSearch({ placeholder, hints }: { placeholder: string; hints?: HeroSearchHints }) {
  const [purpose, setPurpose] = useState<SearchPurpose>('sale');
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <PurposeTabs
        includeAll={false}
        value={purpose}
        onChange={(next: PurposeTabValue) => next !== 'all' && setPurpose(next)}
      />
      <Suspense fallback={<Skeleton className="h-14 w-full rounded-full bg-white/40" />}>
        <SearchBar placeholder={placeholder} hints={hints?.[purpose]} size="lg" purpose={purpose} className="w-full" />
      </Suspense>
    </div>
  );
}
