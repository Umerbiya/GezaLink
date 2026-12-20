import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { SearchX } from 'lucide-react';
import { getLandingIndex, getLandingPage, type LandingPageData } from '@Gezalink/api/public/landing';
import { landingPath, type LandingKey } from '@Gezalink/core-sdk/seo';
import { Link } from '@/i18n/navigation';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { buttonVariants } from '@/components/ui/button';
import { JsonLd } from '@/components/marketplace/json-ld';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { LoadMoreListings } from '@/components/marketplace/load-more-listings';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { landingJsonLd } from '@/lib/listing-seo';
import { SITE_URL, localeAlternates } from '@/lib/seo';

// ISR, like the listing page: the page is public, and the Featured rotation turns over by the hour, so five minutes is fresh enough.
export const revalidate = 300;

type Params = { locale: string; city: string; segment: string };

/** One read per request for both `generateMetadata` and the page. */
const load = cache((city: string, segment: string) => getLandingPage({ citySlug: city, segment }));

type LandingT = Awaited<ReturnType<typeof getTranslations<'landing'>>>;

const typeName = (t: LandingT, key: LandingKey): string => t(`types.${key.type ?? 'all'}`);
const heading = (t: LandingT, key: LandingKey, city: string): string =>
  t(key.purpose === 'rent' ? 'titleRent' : 'titleSale', { types: typeName(t, key), city });
const label = (t: LandingT, key: LandingKey): string => t(key.purpose === 'rent' ? 'labelRent' : 'labelSale', { types: typeName(t, key) });

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale, city, segment } = await params;
  const data = await load(city, segment);
  if (!data) return {};
  const t = await getTranslations({ locale, namespace: 'landing' });
  const title = `${heading(t, data.key, data.city.name)} · Gezalink`;
  const description = t(data.key.purpose === 'rent' ? 'metaDescRent' : 'metaDescSale', { types: typeName(t, data.key), city: data.city.name });
  return {
    title,
    description,
    alternates: localeAlternates(locale, landingPath(data.city.slug, data.key)),
    // A page with nothing on it is not worth a place in a results page; it is also not in the sitemap.
    ...(data.total === 0 && data.featured.length === 0 ? { robots: { index: false, follow: true } } : {}),
    openGraph: { title, description, type: 'website' },
  };
}

function Chips({ children, label: aria }: { children: React.ReactNode; label: string }) {
  return (
    <nav aria-label={aria}>
      <ul className="flex flex-wrap gap-2">{children}</ul>
    </nav>
  );
}

const chipClass = buttonVariants({ variant: 'outline', size: 'sm', shape: 'pill' });

async function SiblingLinks({ data, locale }: { data: LandingPageData; locale: string }) {
  const t = await getTranslations({ locale, namespace: 'landing' });
  const index = await getLandingIndex().catch(() => []);
  const here = index.filter((e) => e.city_id === data.city.id);
  const same = here.filter((e) => e.purpose === data.key.purpose && !(e.type === data.key.type));
  const other = here.filter((e) => e.purpose !== data.key.purpose && e.type === data.key.type);
  const links = [...same, ...other];
  if (links.length === 0) return null;
  return (
    <section aria-labelledby="landing-more-title" className="mt-12 border-t border-border pt-8">
      <h2 id="landing-more-title" className="mb-3 text-lg font-semibold heading-2">{t('moreTitle', { city: data.city.name })}</h2>
      <Chips label={t('moreTitle', { city: data.city.name })}>
        {links.map((e) => {
          const key: LandingKey = { type: e.type, purpose: e.purpose };
          return (
            <li key={`${e.type}-${e.purpose}`}>
              <Link href={landingPath(data.city.slug, key)} className={chipClass}>
                {label(t, key)} <span className="text-muted-foreground">({e.count})</span>
              </Link>
            </li>
          );
        })}
      </Chips>
    </section>
  );
}

export default async function LandingPage({ params }: { params: Promise<Params> }) {
  const { locale, city, segment } = await params;
  setRequestLocale(locale);
  const data = await load(city, segment);
  if (!data) notFound();

  const t = await getTranslations('landing');
  const tNav = await getTranslations('nav');
  const tListings = await getTranslations('listings');
  const tCommon = await getTranslations('common');
  const tDetail = await getTranslations('listingDetail');

  const { key, items, premium, featured, total, areas } = data;
  const title = heading(t, key, data.city.name);
  const purposeHref = `/listings?purpose=${key.purpose}`;
  const empty = total === 0 && premium.length === 0 && featured.length === 0;
  const areaQuery = (id: string) => {
    const q = new URLSearchParams({ purpose: key.purpose, sub_city_id: id });
    if (key.type) q.set('property_type', key.type);
    return `/listings?${q.toString()}`;
  };

  return (
    <PageContainer className="py-8 lg:py-10">
      <JsonLd
        data={landingJsonLd({
          locale,
          cityName: data.city.name,
          citySlug: data.city.slug,
          key,
          name: title,
          items: [...premium, ...featured, ...items].map((i) => ({ id: i.id, title: i.title })),
        })}
      />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: tDetail('breadcrumbHome'), item: `${SITE_URL}/${locale}` },
            { '@type': 'ListItem', position: 2, name: key.purpose === 'rent' ? tNav('rent') : tNav('buy'), item: `${SITE_URL}/${locale}${purposeHref}` },
            { '@type': 'ListItem', position: 3, name: title },
          ],
        }}
      />

      <Breadcrumb aria-label={tCommon('breadcrumb')} className="mb-4">
        <BreadcrumbList className="flex-nowrap gap-1">
          <BreadcrumbItem className="shrink-0">
            <BreadcrumbLink render={<Link href="/" />}>{tDetail('breadcrumbHome')}</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem className="shrink-0">
            <BreadcrumbLink render={<Link href={purposeHref} />}>{key.purpose === 'rent' ? tNav('rent') : tNav('buy')}</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem className="min-w-0">
            <BreadcrumbPage className="truncate">{label(t, key)}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <h1 className="text-2xl font-bold heading-1 sm:text-3xl">{title}</h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">{t('intro', { count: total + premium.length, city: data.city.name })}</p>

      {areas.length > 0 && (
        <div className="mt-5">
          <Chips label={t('areasTitle')}>
            {areas.map((a) => (
              <li key={a.id}>
                <Link href={areaQuery(a.id)} className={chipClass}>
                  {a.name} <span className="text-muted-foreground">({a.count})</span>
                </Link>
              </li>
            ))}
          </Chips>
        </div>
      )}

      {empty ? (
        <div className="mt-8">
          <EmptyState
            icon={SearchX}
            tone="muted"
            title={t('emptyTitle')}
            body={t('emptyBody', { city: data.city.name })}
            action={
              <Link href={purposeHref} className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
                {t('searchAll')}
              </Link>
            }
          />
        </div>
      ) : (
        <>
          {/* A Featured place is paid for by the lister and says so; the strip holds only listings that match this page. */}
          {featured.length > 0 && (
            <section aria-labelledby="landing-featured-title" className="mt-8" data-testid="landing-featured">
              <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 id="landing-featured-title" className="text-xl font-semibold heading-2">{t('featuredTitle', { city: data.city.name })}</h2>
                <p className="text-sm text-muted-foreground">{t('featuredNote')}</p>
              </div>
              <PropertyGrid items={featured} headingLevel="h3" priorityCount={4} />
            </section>
          )}

          {premium.length > 0 && (
            <section aria-labelledby="landing-premium-title" className="mt-8 rounded-2xl bg-muted/50 p-4 sm:p-5" data-testid="premium-strip">
              <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 id="landing-premium-title" className="text-base font-semibold">{tListings('premiumStripTitle')}</h2>
                <p className="text-sm text-muted-foreground">{tListings('premiumStripNote')}</p>
              </div>
              <PropertyGrid items={premium} headingLevel="h3" priorityCount={featured.length > 0 ? 0 : premium.length} />
            </section>
          )}

          {items.length > 0 && (
            <section aria-labelledby="landing-all-title" className="mt-8">
              <h2 id="landing-all-title" className="mb-4 text-xl font-semibold heading-2">{t('allTitle')}</h2>
              <PropertyGrid items={items} headingLevel="h3" priorityCount={featured.length + premium.length > 0 ? 0 : 4} />
              <LoadMoreListings
                filters={data.filters}
                initialCursor={data.nextCursor}
                initialIds={[...premium, ...featured, ...items].map((l) => l.id)}
                initialCount={items.length}
                total={total}
              />
            </section>
          )}
        </>
      )}

      <SiblingLinks data={data} locale={locale} />
    </PageContainer>
  );
}
