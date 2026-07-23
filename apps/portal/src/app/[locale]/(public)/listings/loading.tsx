import { Skeleton, PropertyGridSkeleton } from '@/components/marketplace/skeletons';

export default function ListingsLoading() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="space-y-4">
        <Skeleton className="h-12 w-full rounded-full" />
        <div className="flex items-center justify-between">
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-9 w-44" />
        </div>
      </div>
      <div className="mt-6">
        <PropertyGridSkeleton count={8} />
      </div>
    </div>
  );
}
