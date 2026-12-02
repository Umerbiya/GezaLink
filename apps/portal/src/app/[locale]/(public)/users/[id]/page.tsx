import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound, permanentRedirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { UserRound } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { getListerListings, getListerPage } from '@Gezalink/api/public/lister-profile';
import { StatusBadges, TrustBadges } from '@/components/badges/trust-badges';
import { ListerListingsSection } from '@/components/lister/lister-listings';
import { JsonLd } from '@/components/marketplace/json-ld';
import { PageContainer } from '@/components/marketplace/page-shell';
import { personJsonLd } from '@/lib/lister-seo';
import { localeAlternates, pageTitle } from '@/lib/seo';

export const revalidate = 300;

type Params = { locale: string; id: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale, id } = await params;
  const lister = await getListerPage(id);
  if (!lister) return { title: pageTitle('Not found'), robots: { index: false } };
  const t = await getTranslations({ locale, namespace: 'listerPage' });
  return {
    title: pageTitle(t('titleIndividual', { name: lister.display_name })),
    description: t('descriptionIndividual', { name: lister.display_name }),
    alternates: localeAlternates(locale, `/users/${lister.profile_id}`),
  };
}

export default async function ListerPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<{ page?: string }> }) {
  const { locale, id } = await params;
  const { page } = await searchParams;
  const lister = await getListerPage(id);
  if (!lister) notFound();
  // An agency's page is its own: the person page of an agency owner sends visitors there.
  if (lister.agency_slug) permanentRedirect(`/${locale}/agencies/${lister.agency_slug}`);
  const t = await getTranslations({ locale, namespace: 'listerPage' });
  const listings = await getListerListings(lister.profile_id, Number.parseInt(page ?? '1', 10));
  const avatar = resolveMediaUrl(lister.avatar_key);

  return (
    <PageContainer className="py-6 sm:py-10">
      <JsonLd data={personJsonLd(lister, locale)} />
      <article>
        <header className="flex items-center gap-4">
          <div className="relative grid size-20 shrink-0 place-items-center overflow-hidden rounded-full bg-brand-light text-brand-text sm:size-24">
            {avatar ? <Image src={avatar} alt="" fill sizes="96px" className="object-cover" /> : <UserRound className="size-9" aria-hidden />}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-brand-text">{t('individualEyebrow')}</p>
            <h1 className="mt-1 text-2xl font-bold heading-1 sm:text-3xl">{lister.display_name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <TrustBadges badges={lister.trust_badges} />
              <StatusBadges badges={lister.status_badges} memberSince={lister.member_since} />
            </div>
          </div>
        </header>
        <p className="mt-4 text-sm text-muted-foreground">{t('notice')}</p>
        <ListerListingsSection locale={locale} listings={listings} basePath={`/users/${lister.profile_id}`} />
      </article>
    </PageContainer>
  );
}
