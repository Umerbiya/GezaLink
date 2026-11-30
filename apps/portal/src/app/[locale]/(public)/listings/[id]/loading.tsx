import { Skeleton } from '@/components/ui/skeleton';
import { PageContainer } from '@/components/marketplace/page-shell';

/**
 * Same skeleton as the page: breadcrumb, the gallery at its real aspect (4:3 on a phone, the 3:2
 * mosaic from `md`), the title block (badges, title, location, price, facts) and, from `lg`, the
 * contact rail, so the swap to content does not move anything.
 */
export default function ListingDetailLoading() {
  return (
    <PageContainer className="pb-24 pt-4 sm:pt-6 lg:pb-12">
      <Skeleton className="mb-4 h-5 w-64 max-w-full sm:mb-5" />
      <div className="grid gap-8 lg:grid-cols-3">
        <div className="space-y-8 lg:col-span-2">
          <Skeleton className="aspect-[4/3] w-full rounded-2xl md:aspect-[3/2]" />
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex gap-1.5">
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="h-6 w-16 rounded-full" />
              </div>
              <div className="flex gap-2">
                <Skeleton className="size-10 rounded-full" />
                <Skeleton className="size-10 rounded-full" />
                <Skeleton className="size-10 rounded-full" />
              </div>
            </div>
            <div className="space-y-3">
              <Skeleton className="h-8 w-3/4 sm:h-9" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-9 w-2/5 sm:h-10" />
            </div>
            <div className="flex flex-wrap gap-2 border-y border-border py-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-8 w-24 rounded-lg" />
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
        <div className="hidden lg:block">
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      </div>
    </PageContainer>
  );
}
