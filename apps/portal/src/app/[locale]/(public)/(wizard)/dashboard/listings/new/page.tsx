import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Smartphone } from 'lucide-react';
import { getPublicCitiesWithSubCities } from '@Gezalink/api/public/search';
import { Flag } from '@/components/flag';
import { OwnerAppCta } from '@/components/marketplace/owner-app-cta';
import { EmptyState } from '@/components/marketplace/page-shell';
import { ListingWizard } from '@/components/listing-wizard/wizard';
import { emptyValues } from '@/lib/listing-wizard';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'wizard' });
  return { title: pageTitle(t('title')), robots: PRIVATE_ROBOTS };
}

export default async function NewListingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'wizard' });
  const cities = await getPublicCitiesWithSubCities();
  return (
    <Flag
      name="v2_listing_wizard"
      fallback={<EmptyState as="h1" icon={Smartphone} title={t('flagOff.title')} body={t('flagOff.body')} action={<OwnerAppCta canAskForLink={false} />} />}
    >
      <ListingWizard
        cities={cities}
        initial={{ id: null, status: 'draft', rejection_reason: null, values: emptyValues(), photos: [] }}
      />
    </Flag>
  );
}
