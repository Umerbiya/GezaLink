import { PageContainer } from '@/components/marketplace/page-shell';
import { ListPageSkeleton } from '@/components/marketplace/skeletons';

export default function OwnerLoading() {
  return (
    <PageContainer className="max-w-5xl py-8 lg:py-12">
      <ListPageSkeleton rows={3} />
    </PageContainer>
  );
}
