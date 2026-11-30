import { PageContainer } from '@/components/marketplace/page-shell';
import { PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { Skeleton } from '@/components/ui/skeleton';

export default function DiscountsLoading() {
  return (
    <PageContainer className="py-8 lg:py-12">
      <div aria-busy="true">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="mt-3 h-8 w-64 max-w-full" />
        <Skeleton className="mt-3 h-4 w-96 max-w-full" />
        <div className="mt-8 flex justify-end">
          <Skeleton className="h-10 w-[200px] rounded-lg" />
        </div>
        <div className="mt-6">
          <PropertyGridSkeleton count={4} />
        </div>
      </div>
    </PageContainer>
  );
}
