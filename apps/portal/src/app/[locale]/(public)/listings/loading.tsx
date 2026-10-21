import { Skeleton, PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { PageContainer } from '@/components/marketplace/page-shell';

export default function ListingsLoading() {
  return (
    <PageContainer className="py-8 lg:py-10">
      <div aria-busy="true">
        <Skeleton className="h-8 w-72 max-w-full" />
        <Skeleton className="mt-2.5 h-4 w-24" />
        <div className="mt-6 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
          <Skeleton className="h-12 w-full rounded-full" />
          <div className="flex gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-24 rounded-full" />
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-border pt-4">
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-44" />
          </div>
        </div>
        <div className="mt-8">
          <PropertyGridSkeleton count={8} />
        </div>
      </div>
    </PageContainer>
  );
}
