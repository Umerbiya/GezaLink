// ============================================================================
// GRID SKELETON LOADER
// Exactly mirrors SearchListingCard at all 4 breakpoints:
//   1 col (mobile) → 2 col (sm) → 3 col (md) → 4 col (lg)
// Zero layout shift guaranteed on hydration.
// ============================================================================

function SkeletonCard() {
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm animate-pulse">
      {/* Image canvas — 16:10 ratio */}
      <div className="aspect-[16/10] w-full bg-slate-200" />

      {/* Content */}
      <div className="flex flex-1 flex-col gap-3 p-4">
        {/* Premium badge placeholder */}
        <div className="h-4 w-16 rounded-full bg-slate-200" />

        {/* Title */}
        <div className="space-y-1.5">
          <div className="h-[14px] w-full rounded-md bg-slate-200" />
          <div className="h-[14px] w-3/4 rounded-md bg-slate-200" />
        </div>

        {/* Price */}
        <div className="h-7 w-2/5 rounded-md bg-slate-200" />

        {/* Spec chips row */}
        <div className="flex items-center gap-2">
          <div className="h-6 w-16 rounded-full bg-slate-200" />
          <div className="h-6 w-14 rounded-full bg-slate-200" />
          <div className="h-6 w-20 rounded-full bg-slate-200" />
        </div>

        {/* Location */}
        <div className="flex items-center gap-1.5 mt-auto">
          <div className="h-3 w-3 rounded-full bg-slate-200 flex-shrink-0" />
          <div className="h-3 w-28 rounded-sm bg-slate-200" />
        </div>

        {/* CTA bar */}
        <div className="mt-2 h-10 w-full rounded-xl bg-slate-100" />
      </div>
    </div>
  );
}

// ============================================================================
// EXPORTED SKELETON — matches the 4-column properties grid exactly
// ============================================================================

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="space-y-6">
      {/* Results meta bar placeholder */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-4">
        <div className="h-7 w-72 rounded-lg bg-slate-200 animate-pulse" />
        <div className="h-5 w-24 rounded-md bg-slate-200 animate-pulse" />
      </div>

      {/* 4-column grid — matches page.tsx exactly */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
        {Array.from({ length: count }).map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>
    </div>
  );
}
