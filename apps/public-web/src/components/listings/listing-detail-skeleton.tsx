// ============================================================================
// LISTING DETAIL PAGE SKELETON
// Mirrors the exact structural layout of ListingDetailPage to prevent CLS:
//   - Breadcrumb bar
//   - Hero header (title + price + actions)
//   - Masonry gallery (desktop 2-col + mobile carousel)
//   - Two-column content + sticky rail
// ============================================================================

function Pulse({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-md bg-slate-200 ${className}`} />;
}

// ── Gallery skeleton ─────────────────────────────────────────────────────────

function GallerySkeleton() {
  return (
    <div className="mb-8 overflow-hidden rounded-2xl">
      {/* Desktop */}
      <div className="hidden md:grid grid-cols-2 gap-1" style={{ height: '480px' }}>
        <div className="animate-pulse bg-slate-200" />
        <div className="grid grid-cols-2 grid-rows-2 gap-1">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="animate-pulse bg-slate-200" />
          ))}
        </div>
      </div>
      {/* Mobile */}
      <div className="flex gap-1 md:hidden">
        <div className="aspect-[4/3] w-[85vw] flex-shrink-0 animate-pulse rounded bg-slate-200" />
        <div className="aspect-[4/3] w-[85vw] flex-shrink-0 animate-pulse rounded bg-slate-200 opacity-50" />
      </div>
    </div>
  );
}

// ── Full page skeleton ────────────────────────────────────────────────────────

export function ListingDetailSkeleton() {
  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">

        {/* Breadcrumb */}
        <Pulse className="mb-6 h-4 w-64" />

        {/* Title row */}
        <div className="mb-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <Pulse className="h-8 w-80" />
            <Pulse className="h-5 w-48" />
          </div>
          {/* Action buttons */}
          <div className="flex gap-2">
            <Pulse className="h-10 w-24" />
            <Pulse className="h-10 w-24" />
          </div>
        </div>

        {/* Price + badges */}
        <div className="mb-8 flex flex-wrap items-center gap-3">
          <Pulse className="h-8 w-44" />
          <Pulse className="h-6 w-28 rounded-full" />
          <Pulse className="h-6 w-28 rounded-full" />
        </div>

        {/* Gallery */}
        <GallerySkeleton />

        {/* Two-column layout */}
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-3">

          {/* Left: content (2/3) */}
          <div className="lg:col-span-2 space-y-8">
            {/* Overview */}
            <div className="space-y-3">
              <Pulse className="h-6 w-36" />
              <Pulse className="h-4 w-full" />
              <Pulse className="h-4 w-full" />
              <Pulse className="h-4 w-5/6" />
              <Pulse className="h-4 w-4/5" />
            </div>

            {/* Specs grid */}
            <div>
              <Pulse className="mb-4 h-6 w-48" />
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="animate-pulse rounded-xl bg-slate-200 p-4">
                    <div className="mb-2 h-3 w-16 rounded bg-slate-300" />
                    <div className="h-5 w-20 rounded bg-slate-300" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right: sticky rail (1/3) */}
          <div className="lg:col-span-1">
            <div className="animate-pulse rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <Pulse className="mb-1 h-3 w-24" />
              <Pulse className="mb-6 h-10 w-48" />
              <Pulse className="mb-3 h-14 w-full rounded-xl" />
              <Pulse className="h-12 w-full rounded-xl" />
              <div className="mt-6 border-t border-slate-100 pt-6 flex gap-3">
                <Pulse className="h-12 w-12 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Pulse className="h-4 w-32" />
                  <Pulse className="h-3 w-24" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
