import { ListingsToolbarSkeleton, PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { PageContainer } from '@/components/marketplace/page-shell';

export default function ListingsLoading() {
  return (
    <PageContainer className="py-8 lg:py-10">
      <div aria-busy="true">
        <Skeleton className="h-8 w-72 max-w-full" />
        <ListingsToolbarSkeleton />
        <Skeleton className="mt-4 h-5 w-52" />
        <div className="mt-5">
          <PropertyGridSkeleton count={8} />
        </div>
      </div>
    </PageContainer>
  );
}
