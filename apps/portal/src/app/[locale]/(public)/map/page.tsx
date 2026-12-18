import type { Metadata } from 'next';
import { Suspense } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as Sentry from '@sentry/nextjs';
import { getPublicSubCities } from '@Gezalink/api/public/search';
import { localeAlternates, pageTitle } from '@/lib/seo';
import { MapLoading } from '@/components/marketplace/map-loading';
import { MapView } from './map-view';

// The map is fully client-interactive; skip prerender.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'map' });
  return {
    title: pageTitle(t('title')),
    description: t('metaDescription'),
    alternates: localeAlternates(locale, '/map'),
  };
}

export default async function MapPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const subCities = await getPublicSubCities().catch((error: unknown) => {
    Sentry.captureException(error);
    return [];
  });
  return (
    <Suspense fallback={<div className="h-[calc(100dvh-var(--header-h))]"><MapLoading /></div>}>
      <MapView subCities={subCities} />
    </Suspense>
  );
}
