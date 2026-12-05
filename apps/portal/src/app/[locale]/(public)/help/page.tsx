import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ArrowRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { HELP_ICONS, HELP_TOPICS } from '@/lib/help';
import { localeAlternates, pageTitle } from '@/lib/seo';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'help' });
  return { title: pageTitle(t('title')), description: t('metaDescription'), alternates: localeAlternates(locale, '/help') };
}

export default async function HelpIndexPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('help');

  return (
    <PageContainer size="narrow" className="py-10 sm:py-14">
      <PageHeader title={t('title')} description={t('subtitle')} />
      <ul className="mt-8 grid gap-4 sm:grid-cols-2">
        {HELP_TOPICS.map((topic) => {
          const Icon = HELP_ICONS[topic];
          return (
            <li key={topic}>
              <Link
                href={`/help/${topic}`}
                className="group flex h-full flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm outline-none transition-[border-color,box-shadow] hover:border-brand/40 hover:shadow-md focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="grid size-11 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
                  <Icon className="size-5" />
                </span>
                <span className="text-lg font-semibold text-foreground">{t(`topics.${topic}.title`)}</span>
                <span className="text-sm leading-relaxed text-muted-foreground">{t(`topics.${topic}.summary`)}</span>
                <span className="mt-auto inline-flex items-center gap-1.5 text-sm font-semibold text-brand-text">
                  {t('read')} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5 rtl:rotate-180" aria-hidden />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="mt-10 text-sm text-muted-foreground">
        {t('stillStuck')}{' '}
        <Link href="/company/contact" className="rounded-sm font-medium text-brand-text underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
          {t('contactUs')}
        </Link>
        {' · '}
        <Link href="/company/faq" className="rounded-sm font-medium text-brand-text underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
          {t('faqLink')}
        </Link>
      </p>
    </PageContainer>
  );
}
