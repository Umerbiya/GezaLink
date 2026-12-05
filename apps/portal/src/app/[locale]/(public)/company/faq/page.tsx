import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ChevronDown } from 'lucide-react';
import { JsonLd } from '@/components/marketplace/json-ld';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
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

/**
 * Questions grouped by who is asking (audit A-18). Each group is a section with an anchor, so a
 * link or the jump bar lands on the right block. The ids double as message-key suffixes
 * (`faqGroup<Id>`).
 */
const GROUPS = [
  { id: 'browse', keys: ['faq1', 'faq4'] },
  { id: 'verify', keys: ['faq2', 'faq6'] },
  { id: 'contact', keys: ['faq3', 'faq7'] },
  { id: 'owners', keys: ['faq5', 'faq8'] },
] as const;

const FAQ_KEYS = GROUPS.flatMap((g) => g.keys);

const groupTitleKey = {
  browse: 'faqGroupBrowse',
  verify: 'faqGroupVerify',
  contact: 'faqGroupContact',
  owners: 'faqGroupOwners',
} as const;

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

      {/* Plain anchors: they work without JS and keep the topic in the URL. */}
      <nav aria-label={t('faqJumpLabel')} className="mt-8">
        <ul className="flex flex-wrap gap-2">
          {GROUPS.map((g) => (
            <li key={g.id}>
              <a
                href={`#faq-${g.id}`}
                className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill', className: 'font-medium' })}
              >
                {t(groupTitleKey[g.id])}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-10 space-y-10">
        {GROUPS.map((g, gi) => (
          <section key={g.id} id={`faq-${g.id}`} aria-labelledby={`faq-${g.id}-title`} className="scroll-mt-24">
            <h2 id={`faq-${g.id}-title`} className="text-lg font-semibold">
              {t(groupTitleKey[g.id])}
            </h2>
            {/* Native disclosure: keyboard and screen-reader support for free, works without JS. */}
            <div className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              {g.keys.map((k, i) => (
                <details key={k} className="group" open={gi === 0 && i === 0}>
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
          </section>
        ))}
      </div>

      <div className="mt-10 rounded-2xl border border-brand/20 bg-brand-light/60 p-6 text-center">
        <p className="font-semibold">{t('faqMoreTitle')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('contactIntro')}</p>
        <Link href="/company/contact" className={buttonVariants({ size: 'md', shape: 'pill', className: 'mt-4' })}>
          {t('contactTitle')}
        </Link>
      </div>
    </PageContainer>
  );
}
