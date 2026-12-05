import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { localeAlternates, pageTitle } from '@/lib/seo';
import { SUPPORT_EMAIL } from '@/lib/site-config';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return {
    title: pageTitle(t('privacyTitle')),
    description: t('tagline'),
    alternates: localeAlternates(locale, '/company/privacy'),
  };
}

const LAST_UPDATED = '2026-12-05';
const LINK_CLASS =
  'rounded-sm font-medium text-brand-text underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50';

export default async function PrivacyPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

  const sections = [
    { key: 'collect', body: t('privacy.collectBody') },
    {
      key: 'guest',
      body: t.rich('privacy.guestBody', {
        em: (chunks) => <em>{chunks}</em>,
        link: (chunks) => (
          <Link href="/favorites" className={LINK_CLASS}>
            {chunks}
          </Link>
        ),
      }),
    },
    { key: 'use', body: t('privacy.useBody') },
    { key: 'messages', body: t('privacy.messagesBody') },
    { key: 'documents', body: t('privacy.documentsBody') },
    { key: 'sharing', body: t('privacy.sharingBody') },
    { key: 'retention', body: t('privacy.retentionBody') },
    {
      key: 'rights',
      body: t.rich('privacy.rightsBody', {
        settings: (chunks) => (
          <Link href="/account/profile" className={LINK_CLASS}>
            {chunks}
          </Link>
        ),
        email: () => (
          <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK_CLASS}>
            {SUPPORT_EMAIL}
          </a>
        ),
      }),
    },
  ];

  return (
    <PageContainer size="narrow" as="article" className="py-12 sm:py-16">
      <PageHeader
        title={t('privacyTitle')}
        description={
          <>
            {t('lastUpdated')} <time dateTime={LAST_UPDATED}>{LAST_UPDATED}</time>
          </>
        }
      />
      <div className="mt-10 space-y-9">
        {sections.map((s) => (
          <section key={s.key} aria-labelledby={`privacy-${s.key}`}>
            <h2 id={`privacy-${s.key}`} className="text-lg font-semibold heading-2">
              {t(`privacy.${s.key}Title`)}
            </h2>
            <p className="mt-2.5 max-w-prose text-base leading-7 text-muted-foreground">{s.body}</p>
          </section>
        ))}
      </div>
    </PageContainer>
  );
}
