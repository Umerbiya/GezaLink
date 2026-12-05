import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { localeAlternates, pageTitle } from '@/lib/seo';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return {
    title: pageTitle(t('termsTitle')),
    description: t('tagline'),
    alternates: localeAlternates(locale, '/company/terms'),
  };
}

const SECTIONS = [
  'using',
  'accounts',
  'listings',
  'conduct',
  'contacting',
  'fees',
  'refunds',
  'suspension',
  'liability',
  'changes',
] as const;
const LAST_UPDATED = '2026-12-05';

export default async function TermsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

  return (
    <PageContainer size="narrow" as="article" className="py-12 sm:py-16">
      <PageHeader
        title={t('termsTitle')}
        description={
          <>
            {t('lastUpdated')} <time dateTime={LAST_UPDATED}>{LAST_UPDATED}</time>
          </>
        }
      />
      <ol className="mt-10 space-y-9">
        {SECTIONS.map((key, i) => (
          <li key={key}>
            <section aria-labelledby={`terms-${key}`}>
              <h2 id={`terms-${key}`} className="flex gap-3 text-lg font-semibold heading-2">
                <span className="tabular-nums text-brand-text" aria-hidden>{i + 1}.</span>
                {t(`terms.${key}Title`)}
              </h2>
              <p className="mt-2.5 max-w-prose pl-7 text-base leading-7 text-muted-foreground">{t(`terms.${key}Body`)}</p>
            </section>
          </li>
        ))}
      </ol>
    </PageContainer>
  );
}
