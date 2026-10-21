import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Tag } from 'lucide-react';
import { getDiscountedListings } from '@Gezalink/api/public/search';
import { splitDiscountSections } from '@/lib/discount';
import { localeAlternates } from '@/lib/seo';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { EmptyState, PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { ctaVariants } from '@/components/marketplace/cta';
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
    { key: 'endingSoon' as const, data: endingSoon },
    { key: 'priceDrops' as const, data: priceDrops },
  ].filter((s) => s.data.length > 0);

  return (
    <PageContainer className="py-8 lg:py-12">
      <PageHeader eyebrow={t('eyebrow')} eyebrowClassName="text-danger" title={t('title')} description={t('subtitle')} />

      {sections.length === 0 ? (
        <EmptyState
          className="mt-10"
          icon={Tag}
          tone="danger"
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={
            <Link href="/listings" className={ctaVariants()}>
              {t('browseAll')}
            </Link>
          }
        />
      ) : (
        <div className="mt-10 space-y-14">
          {sections.map((section) => (
            <section key={section.key} aria-labelledby={`deals-${section.key}`}>
              <div className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 id={`deals-${section.key}`} className="text-xl font-bold tracking-[-0.01em] sm:text-2xl">
                  {t(`${section.key}Title`)}
                </h2>
                <span className="rounded-full bg-danger-bg px-2.5 py-0.5 text-xs font-bold tabular-nums text-danger">
                  {section.data.length}
                </span>
                <p className="w-full text-sm text-muted-foreground">{t(`${section.key}Subtitle`)}</p>
              </div>
              <PropertyGrid items={section.data} />
            </section>
          ))}
        </div>
      )}
    </PageContainer>
  );
}
