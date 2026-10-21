import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ShieldCheck, Handshake, MapPin } from 'lucide-react';
import { JsonLd } from '@/components/marketplace/json-ld';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { ctaVariants } from '@/components/marketplace/cta';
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

export default async function AboutPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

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

      <ul className="mt-12 grid gap-5 sm:grid-cols-3">
        {pillars.map((p) => (
          <li key={p.key} className="rounded-2xl border border-border bg-card p-6 shadow-sm">
            <span className="grid size-11 place-items-center rounded-xl bg-brand-light text-brand" aria-hidden>
              <p.icon className="size-5" />
            </span>
            <h2 className="mt-4 font-semibold">{t(`pillar${p.key}Title`)}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t(`pillar${p.key}Body`)}</p>
          </li>
        ))}
      </ul>

      <div className="mt-12 flex flex-wrap gap-3">
        <Link href="/listings" className={ctaVariants()}>
          {t('aboutBrowseCta')}
        </Link>
        <Link href="/company/contact" className={ctaVariants({ variant: 'outline' })}>
          {t('contactTitle')}
        </Link>
      </div>
    </PageContainer>
  );
}
