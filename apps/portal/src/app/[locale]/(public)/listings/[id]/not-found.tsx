import { useTranslations } from 'next-intl';
import { SearchX } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { ctaVariants } from '@/components/marketplace/cta';

export default function ListingNotFound() {
  const t = useTranslations('errors');
  return (
    <PageContainer size="narrow" className="py-16 sm:py-24">
      <EmptyState
        icon={SearchX}
        title={<span role="heading" aria-level={1}>{t('listingNotFound')}</span>}
        body={t('listingNotFoundBody')}
        action={
          <Link href="/listings" className={ctaVariants()}>
            {t('browseInventory')}
          </Link>
        }
      />
    </PageContainer>
  );
}
