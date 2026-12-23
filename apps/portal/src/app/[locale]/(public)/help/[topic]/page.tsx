import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ChevronLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { BadgesExplainer } from '@/components/marketplace/badges-explainer';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { WhenPlansOpen } from '@/components/marketplace/when-plans-open';
import { HELP_RELATED, HELP_TOPICS, isHelpTopic, type HelpSection } from '@/lib/help';
import { routing } from '@/i18n/routing';
import { localeAlternates, pageTitle } from '@/lib/seo';

type Params = { locale: string; topic: string };

export function generateStaticParams() {
  return routing.locales.flatMap((locale) => HELP_TOPICS.map((topic) => ({ locale, topic })));
}

export const dynamicParams = false;

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale, topic } = await params;
  if (!isHelpTopic(topic)) return {};
  const t = await getTranslations({ locale, namespace: 'help' });
  return {
    title: pageTitle(t(`topics.${topic}.title`)),
    description: t(`topics.${topic}.summary`),
    alternates: localeAlternates(locale, `/help/${topic}`),
  };
}

export default async function HelpTopicPage({ params }: { params: Promise<Params> }) {
  const { locale, topic } = await params;
  if (!isHelpTopic(topic)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations('help');
  const sections = t.raw(`pages.${topic}.sections`) as HelpSection[];

  return (
    <PageContainer size={topic === 'badges' ? 'default' : 'narrow'} className="py-10 sm:py-14">
      <Link
        href="/help"
        className="mb-5 inline-flex min-h-10 items-center gap-1 rounded-sm text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('backToHelp')}
      </Link>
      <PageHeader title={t(`topics.${topic}.title`)} description={t(`pages.${topic}.intro`)} />

      {topic === 'badges' ? <BadgesExplainer headingLevel="h2" className="mt-8" /> : null}

      <div className={topic === 'badges' ? 'mt-10 max-w-3xl space-y-9' : 'mt-10 space-y-9'}>
        {sections.map((s, i) => (
          <section key={s.title} aria-labelledby={`help-${i}`}>
            <h2 id={`help-${i}`} className="text-lg font-semibold heading-2">{s.title}</h2>
            <p className="mt-2.5 max-w-prose text-base leading-7 text-muted-foreground">{s.body}</p>
            {s.items?.length ? (
              <ul className="mt-3 max-w-prose list-disc space-y-2 ps-5 text-base leading-7 text-muted-foreground marker:text-brand-text">
                {s.items.map((item) => <li key={item}>{item}</li>)}
              </ul>
            ) : null}
          </section>
        ))}
      </div>

      <nav aria-label={t('relatedLabel')} className="mt-12 flex flex-wrap gap-3 border-t border-border pt-6">
        {HELP_RELATED[topic].map((r) => {
          const link = (
            <Link key={r.href} href={r.href} className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
              {t(`related.${r.labelKey}`)}
            </Link>
          );
          return r.href === '/pricing' ? <WhenPlansOpen key={r.href}>{link}</WhenPlansOpen> : link;
        })}
      </nav>
    </PageContainer>
  );
}
