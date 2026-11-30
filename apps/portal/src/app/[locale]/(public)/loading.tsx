import { PageContainer } from '@/components/marketplace/page-shell';
import { PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Fallback for any `(public)` page without a `loading.tsx` of its own. Shaped to the home page
 * (headline, subtitle, search, then a grid), which is the one that reads two tables, and
 * generic enough not to look wrong on the list pages that also land here.
 */
export default function PublicLoading() {
  return (
    <PageContainer className="py-14 lg:py-20">
      <div aria-busy="true">
        <Skeleton className="h-12 w-3/4 max-w-xl" />
        <Skeleton className="mt-4 h-5 w-full max-w-lg" />
        <Skeleton className="mt-8 h-14 w-full max-w-xl rounded-full" />
        <div className="mt-14">
          <PropertyGridSkeleton count={4} />
        </div>
      </div>
    </PageContainer>
  );
}
