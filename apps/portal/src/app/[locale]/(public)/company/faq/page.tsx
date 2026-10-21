import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ChevronDown } from 'lucide-react';
import { JsonLd } from '@/components/marketplace/json-ld';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { ctaVariants } from '@/components/marketplace/cta';
import { Link } from '@/i18n/navigation';
import { localeAlternates, pageTitle } from '@/lib/seo';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return {
    title: pageTitle(t('faqTitle')),
    description: t('tagline'),
    alternates: localeAlternates(locale, '/company/faq'),
  };
}

const FAQ_KEYS = ['faq1', 'faq2', 'faq3', 'faq4', 'faq5'] as const;

export default async function FaqPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

  return (
    <PageContainer size="narrow" className="py-12 sm:py-16">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: FAQ_KEYS.map((k) => ({
            '@type': 'Question',
            name: t(`${k}q`),
            acceptedAnswer: { '@type': 'Answer', text: t(`${k}a`) },
          })),
        }}
      />
      <PageHeader title={t('faqTitle')} description={t('faqIntro')} />

      {/* Native disclosure: keyboard and screen-reader support for free, works without JS. */}
      <div className="mt-10 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        {FAQ_KEYS.map((k, i) => (
          <details key={k} className="group" open={i === 0}>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 font-semibold transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-6 [&::-webkit-details-marker]:hidden">
              {t(`${k}q`)}
              <ChevronDown
                className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <p className="max-w-prose px-5 pb-5 text-[0.9375rem] leading-7 text-muted-foreground sm:px-6">{t(`${k}a`)}</p>
          </details>
        ))}
      </div>

      <div className="mt-10 rounded-2xl border border-brand/20 bg-brand-light/60 p-6 text-center">
        <p className="font-semibold">{t('faqMoreTitle')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('contactIntro')}</p>
        <Link href="/company/contact" className={ctaVariants({ className: 'mt-4' })}>
          {t('contactTitle')}
        </Link>
      </div>
    </PageContainer>
  );
}
