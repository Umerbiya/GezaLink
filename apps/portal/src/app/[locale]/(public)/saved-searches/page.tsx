import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { SavedSearchesView } from '@/components/marketplace/saved-searches-view';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'savedSearches' });
  return { title: pageTitle(t('title')), robots: PRIVATE_ROBOTS };
}

export default async function SavedSearchesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('savedSearches');

  return (
    <PageContainer size="narrow" className="py-8 lg:py-12">
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="mt-8">
        <SavedSearchesView />
      </div>
    </PageContainer>
  );
}
