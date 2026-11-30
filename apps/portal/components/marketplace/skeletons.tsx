import { Skeleton } from '@/components/ui/skeleton';

/**
 * Matches `PropertyCard`'s footprint tier for tier (price, title, location, specs), so the grid
 * does not reflow when the cards arrive.
 */
export function PropertyCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card" aria-hidden>
      <Skeleton className="aspect-[4/3] w-full rounded-none" />
      <div className="p-4">
        <Skeleton className="h-7 w-2/5" />
        <Skeleton className="mt-2 h-[1.4rem] w-4/5" />
        <Skeleton className="mt-1.5 h-5 w-3/5" />
        <div className="mt-3 flex items-center gap-4 border-t border-border pt-3">
          <Skeleton className="h-5 w-16" />
          <Skeleton className="h-5 w-9" />
          <Skeleton className="h-5 w-9" />
          <Skeleton className="h-5 w-14" />
        </div>
      </div>
    </div>
  );
}

export function PropertyGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <PropertyCardSkeleton key={i} />
      ))}
    </div>
  );
}

/** The `/listings` toolbar's footprint: control row, type chips, then the results line. */
export function ListingsToolbarSkeleton() {
  return (
    <div aria-hidden>
      <div className="flex flex-wrap items-center gap-2 py-3 md:gap-3">
        <Skeleton className="h-10 w-48 rounded-full" />
        <Skeleton className="order-last h-10 w-full rounded-full md:order-none md:w-auto md:min-w-72 md:flex-1" />
        <Skeleton className="h-10 w-28 rounded-lg" />
        <Skeleton className="h-10 w-[180px] rounded-lg" />
        <Skeleton className="ml-auto h-10 w-32 rounded-full md:ml-0" />
      </div>
      <div className="mt-1 flex gap-2 overflow-hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-24 shrink-0 rounded-full" />
        ))}
      </div>
    </div>
  );
}

/** Page header + stacked rows: the shape of every account list page. */
export function ListPageSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-busy="true">
      <Skeleton className="h-8 w-56 max-w-full" />
      <Skeleton className="mt-2.5 h-4 w-80 max-w-full" />
      <div className="mt-8 space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 rounded-2xl border border-border bg-card p-4">
            <Skeleton className="size-14 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3.5 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
