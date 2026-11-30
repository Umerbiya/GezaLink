import { useTranslations } from 'next-intl';
import { SearchX } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';

/**
 * A listing that is gone (rented, sold, taken down) is the common case, so the way out is a search:
 * all homes first, then the two purposes and the map.
 */
export default function ListingNotFound() {
  const t = useTranslations('errors');
  const tNav = useTranslations('nav');
  return (
    <PageContainer size="narrow" className="py-16 sm:py-24">
      <EmptyState
        icon={SearchX}
        as="h1"
        title={t('listingNotFound')}
        body={t('listingNotFoundBody')}
        action={
          <>
            <Link href="/listings" className={buttonVariants({ size: 'md', shape: 'pill' })}>
              {t('browseAllHomes')}
            </Link>
            <Link href="/listings?purpose=rent" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
              {tNav('rent')}
            </Link>
            <Link href="/listings?purpose=sale" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
              {tNav('buy')}
            </Link>
            <Link href="/map" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
              {tNav('map')}
            </Link>
          </>
        }
      />
    </PageContainer>
  );
}
