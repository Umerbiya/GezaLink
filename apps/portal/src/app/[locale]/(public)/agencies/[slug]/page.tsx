import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Globe, Languages, MapPin, Phone, ScrollText } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { getAgencyPage, getListerListings } from '@Gezalink/api/public/lister-profile';
import { StatusBadges, TrustBadges } from '@/components/badges/trust-badges';
import { ListerListingsSection } from '@/components/lister/lister-listings';
import { JsonLd } from '@/components/marketplace/json-ld';
import { PageContainer } from '@/components/marketplace/page-shell';
import { agencyJsonLd } from '@/lib/lister-seo';
import { localeAlternates, pageTitle } from '@/lib/seo';

export const revalidate = 300;

type Params = { locale: string; slug: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale, slug } = await params;
  const agency = await getAgencyPage(slug);
  if (!agency) return { title: pageTitle('Not found'), robots: { index: false } };
  const t = await getTranslations({ locale, namespace: 'listerPage' });
  const about = (locale === 'am' ? agency.about_am ?? agency.about_en : agency.about_en ?? agency.about_am)?.slice(0, 160);
  return {
    title: pageTitle(t('titleAgency', { name: agency.business_name })),
    description: about || t('descriptionAgency', { name: agency.business_name }),
    alternates: localeAlternates(locale, `/agencies/${agency.slug}`),
  };
}

export default async function AgencyPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<{ page?: string }> }) {
  const { locale, slug } = await params;
  const { page } = await searchParams;
  const agency = await getAgencyPage(slug);
  if (!agency) notFound();
  const t = await getTranslations({ locale, namespace: 'listerPage' });
  const listings = await getListerListings(agency.profile_id, Number.parseInt(page ?? '1', 10));
  const logo = resolveMediaUrl(agency.logo_key);
  const cover = resolveMediaUrl(agency.cover_key);
  const about = (locale === 'am' ? agency.about_am ?? agency.about_en : agency.about_en ?? agency.about_am) ?? '';
  const place = [agency.office_address, agency.sub_city_name, agency.city_name].filter(Boolean).join(', ');

  return (
    <PageContainer className="py-6 sm:py-10">
      <JsonLd data={agencyJsonLd(agency, locale)} />
      <article>
        <div className="relative aspect-3/1 max-h-60 w-full overflow-hidden rounded-2xl bg-brand-light">
          {cover ? <Image src={cover} alt="" fill priority sizes="(min-width: 1280px) 1200px, 100vw" className="object-cover" /> : null}
        </div>
        <header className="-mt-10 flex flex-col gap-4 px-4 sm:-mt-12 sm:flex-row sm:items-end sm:px-6">
          <div className="relative size-24 shrink-0 overflow-hidden rounded-2xl border-4 border-background bg-card shadow-sm sm:size-28">
            {logo ? <Image src={logo} alt={t('logoAlt', { name: agency.business_name })} fill sizes="112px" className="object-contain" /> : null}
          </div>
          <div className="min-w-0 pb-1">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-brand-text">{t('agencyEyebrow')}</p>
            <h1 className="mt-1 text-2xl font-bold heading-1 sm:text-3xl">{agency.business_name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <TrustBadges badges={agency.trust_badges} />
              <StatusBadges badges={agency.status_badges} memberSince={agency.member_since} />
            </div>
          </div>
        </header>

        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section aria-labelledby="about-heading">
            <h2 id="about-heading" className="text-lg font-semibold">{t('about')}</h2>
            <p className="mt-2 max-w-prose whitespace-pre-line leading-relaxed text-foreground/85">{about || '—'}</p>
          </section>
          <aside aria-labelledby="details-heading" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <h2 id="details-heading" className="text-base font-semibold">{t('details')}</h2>
            <dl className="mt-3 space-y-3 text-sm">
              {place && <div className="flex gap-2.5"><dt><MapPin className="size-4 text-muted-foreground" aria-label={t('office')} /></dt><dd>{place}</dd></div>}
              {agency.office_phone && <div className="flex gap-2.5"><dt><Phone className="size-4 text-muted-foreground" aria-label={t('phone')} /></dt><dd dir="ltr"><a className="rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50" href={`tel:${agency.office_phone}`}>{agency.office_phone}</a></dd></div>}
              {agency.website && <div className="flex gap-2.5"><dt><Globe className="size-4 text-muted-foreground" aria-label={t('website')} /></dt><dd className="min-w-0 truncate" dir="ltr"><a className="rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50" href={agency.website} rel="noopener noreferrer nofollow" target="_blank">{agency.website.replace(/^https?:\/\//, '')}</a></dd></div>}
              {agency.languages.length > 0 && <div className="flex gap-2.5"><dt><Languages className="size-4 text-muted-foreground" aria-label={t('languages')} /></dt><dd>{agency.languages.map((l) => t(`languageNames.${l}` as never)).join(', ')}</dd></div>}
              {agency.license_number && <div className="flex gap-2.5"><dt><ScrollText className="size-4 text-muted-foreground" aria-label={t('licence')} /></dt><dd dir="ltr">{agency.license_number}</dd></div>}
            </dl>
          </aside>
        </div>

        <ListerListingsSection locale={locale} listings={listings} basePath={`/agencies/${agency.slug}`} />
      </article>
    </PageContainer>
  );
}
