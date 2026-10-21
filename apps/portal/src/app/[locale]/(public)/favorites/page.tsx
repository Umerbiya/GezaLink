import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { FavoritesView } from '@/components/marketplace/favorites-view';
import { ClearGuestData } from '@/components/marketplace/clear-guest-data';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'account' });
  return { title: pageTitle(t('savedHomesTitle')), robots: PRIVATE_ROBOTS };
}

export default async function FavoritesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('account');

  return (
    <PageContainer className="py-8 lg:py-12">
      <PageHeader title={t('savedHomesTitle')} description={t('savedHomesSubtitle')} />
      <div className="mt-8">
        <FavoritesView />
      </div>
      <div className="mt-16 border-t border-border pt-6">
        <ClearGuestData />
      </div>
    </PageContainer>
  );
}
