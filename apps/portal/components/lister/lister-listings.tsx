import { getTranslations } from 'next-intl/server';
import { Home } from 'lucide-react';
import type { ListerListings } from '@Gezalink/api/public/lister-profile';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/marketplace/page-shell';
import { PropertyGrid } from '@/components/marketplace/property-grid';

/** The lister's live listings with simple previous / next paging (a crawlable `?page=` link, no client state). */
export async function ListerListingsSection({ locale, listings, basePath }: { locale: string; listings: ListerListings; basePath: string }) {
  const t = await getTranslations({ locale, namespace: 'listerPage' });
  const href = (page: number) => (page > 1 ? `${basePath}?page=${page}` : basePath);
  return (
    <section aria-labelledby="lister-listings" className="mt-10">
      <h2 id="lister-listings" className="text-xl font-bold heading-2">{t('listingsTitle')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('listingsCount', { count: listings.total })}</p>
      <div className="mt-5">
        {listings.items.length === 0 ? (
          <EmptyState
            icon={Home} tone="muted" title={t('noListings')} body={t('noListingsBody')}
            action={<Link href="/listings" className={buttonVariants({ size: 'md' })}>{t('browseAll')}</Link>}
          />
        ) : (
          <PropertyGrid items={listings.items} headingLevel="h3" />
        )}
      </div>
      {listings.page_count > 1 && (
        <nav aria-label={t('pagination')} className="mt-6 flex items-center justify-between">
          {listings.page > 1 ? <Link href={href(listings.page - 1)} className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('prev')}</Link> : <span />}
          <span className="text-sm text-muted-foreground">{t('pageOf', { page: listings.page, count: listings.page_count })}</span>
          {listings.page < listings.page_count ? <Link href={href(listings.page + 1)} className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('next')}</Link> : <span />}
        </nav>
      )}
    </section>
  );
}
