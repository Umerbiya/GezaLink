import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ShieldCheck, Handshake, MapPin, FileCheck2, BadgeCheck } from 'lucide-react';
import { getMarketplaceStats } from '@Gezalink/api/public/search';
import { JsonLd } from '@/components/marketplace/json-ld';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { SITE_URL, localeAlternates, pageTitle } from '@/lib/seo';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return {
    title: pageTitle(t('aboutTitle')),
    description: t('tagline'),
    alternates: localeAlternates(locale, '/company/about'),
  };
}

// The figures are public aggregates; a few minutes of staleness is invisible.
export const revalidate = 300;

export default async function AboutPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');
  const tHome = await getTranslations('home');
  const stats = await getMarketplaceStats();

  // Only real, non-zero aggregates (same rule as the home page): no placeholder figures.
  const nf = new Intl.NumberFormat(locale === 'am' ? 'am-ET' : 'en-US');
  const statItems = stats
    ? [
        { value: stats.activeListings, label: tHome('statsActiveListings') },
        { value: stats.verifiedListings, label: tHome('statsVerifiedListings') },
        { value: stats.subCities, label: tHome('statsSubcities') },
      ].filter((s) => s.value > 0)
    : [];

  const verifySteps = [
    { icon: FileCheck2, key: 'Submit' },
    { icon: ShieldCheck, key: 'Check' },
    { icon: BadgeCheck, key: 'Publish' },
  ] as const;

  const pillars = [
    { icon: ShieldCheck, key: 'Verified' },
    { icon: Handshake, key: 'Agent' },
    { icon: MapPin, key: 'Addis' },
  ] as const;

  return (
    <PageContainer className="max-w-5xl py-12 sm:py-16">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Organization',
          name: 'GezaLink',
          url: SITE_URL,
          description: t('tagline'),
          areaServed: 'Addis Ababa, Ethiopia',
        }}
      />
      <PageHeader title={t('aboutTitle')} description={t('tagline')} />

      <div className="mt-8 max-w-prose space-y-5 text-base leading-7 text-muted-foreground">
        <p>{t('aboutP1')}</p>
        <p>{t('aboutP2')}</p>
      </div>

      {statItems.length > 0 && (
        <dl className="mt-10 grid grid-cols-1 gap-6 rounded-2xl border border-border bg-card p-6 shadow-sm min-[420px]:grid-cols-3">
          {statItems.map((s) => (
            <div key={s.label} className="flex flex-col-reverse">
              <dt className="mt-1 text-sm leading-snug text-muted-foreground">{s.label}</dt>
              <dd className="text-3xl font-bold tabular-nums text-foreground">{nf.format(s.value)}</dd>
            </div>
          ))}
        </dl>
      )}

      <ul className="mt-12 grid gap-5 sm:grid-cols-3">
        {pillars.map((p) => (
          <li key={p.key} className="rounded-2xl border border-border bg-card p-6 shadow-sm">
            <span className="grid size-11 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
              <p.icon className="size-5" />
            </span>
            <h2 className="mt-4 font-semibold">{t(`pillar${p.key}Title`)}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t(`pillar${p.key}Body`)}</p>
          </li>
        ))}
      </ul>

      <section id="verification" aria-labelledby="about-verify-title" className="mt-14 scroll-mt-24">
        <h2 id="about-verify-title" className="text-2xl font-bold heading-2">
          {t('aboutVerifyTitle')}
        </h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-3">
          {verifySteps.map((s, i) => (
            <li key={s.key} className="rounded-2xl border border-border bg-card p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="grid size-10 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
                  <s.icon className="size-5" />
                </span>
                <span className="text-sm font-semibold tabular-nums text-gold-text" aria-hidden>0{i + 1}</span>
              </div>
              <h3 className="mt-4 font-semibold">{t(`aboutVerify${s.key}Title`)}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t(`aboutVerify${s.key}Body`)}</p>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-12 flex flex-wrap gap-3">
        <Link href="/listings" className={buttonVariants({ size: 'md', shape: 'pill' })}>
          {t('aboutBrowseCta')}
        </Link>
        <Link href="/company/contact" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
          {t('contactTitle')}
        </Link>
      </div>
    </PageContainer>
  );
}
