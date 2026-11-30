import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Tag } from 'lucide-react';
import { getDiscountedListings } from '@Gezalink/api/public/search';
import { splitDiscountSections } from '@/lib/discount';
import { localeAlternates } from '@/lib/seo';
import { DealsView } from '@/components/marketplace/deals-view';
import { EmptyState, PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'discounts' });
  return { title: t('metaTitle'), description: t('subtitle'), alternates: localeAlternates(locale, '/discounts') };
}

// Deals expire by the clock, not a cron — revalidate often so an expired price
// drop never lingers in a cached render (the split helper re-checks at read time).
export const revalidate = 60;

export default async function DiscountsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const t = await getTranslations({ locale, namespace: 'discounts' });
  const items = await getDiscountedListings();
  const { endingSoon, priceDrops } = splitDiscountSections(items);
  const sections = [
    { key: 'endingSoon' as const, items: endingSoon },
    { key: 'priceDrops' as const, items: priceDrops },
  ].filter((s) => s.items.length > 0);

  return (
    <PageContainer className="py-8 lg:py-12">
      <PageHeader eyebrow={t('eyebrow')} eyebrowClassName="text-danger-text" title={t('title')} description={t('subtitle')} />

      {sections.length === 0 ? (
        <EmptyState
          className="mt-10"
          icon={Tag}
          tone="danger"
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={
            <Link href="/listings" className={buttonVariants({ size: 'md', shape: 'pill' })}>
              {t('browseAll')}
            </Link>
          }
        />
      ) : (
        <DealsView sections={sections} />
      )}
    </PageContainer>
  );
}
