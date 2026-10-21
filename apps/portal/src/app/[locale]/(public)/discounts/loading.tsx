import { PageContainer } from '@/components/marketplace/page-shell';
import { PropertyGridSkeleton, Skeleton } from '@/components/marketplace/skeletons';

export default function DiscountsLoading() {
  return (
    <PageContainer className="py-8 lg:py-12">
      <div aria-busy="true">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="mt-3 h-8 w-64 max-w-full" />
        <Skeleton className="mt-3 h-4 w-96 max-w-full" />
        <div className="mt-10">
          <PropertyGridSkeleton count={4} />
        </div>
      </div>
    </PageContainer>
  );
}
