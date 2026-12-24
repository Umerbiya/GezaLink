import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Lock, Search, Smartphone } from 'lucide-react';
import { getMyListingAction } from '@Gezalink/api/modules/listings/actions';
import { getPublicCitiesWithSubCities } from '@Gezalink/api/public/search';
import { Flag } from '@/components/flag';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { OwnerAppCta } from '@/components/marketplace/owner-app-cta';
import { EmptyState } from '@/components/marketplace/page-shell';
import { ListingWizard } from '@/components/listing-wizard/wizard';
import { fromDetail, isEditableInWizard, WIZARD_STEPS, type WizardStep } from '@/lib/listing-wizard';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'wizard' });
  return { title: pageTitle(t('editTitle')), robots: PRIVATE_ROBOTS };
}

export default async function EditListingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ step?: string }>;
}) {
  const { locale, id } = await params;
  const { step } = await searchParams;
  const t = await getTranslations({ locale, namespace: 'wizard' });
  const back = <Link href="/dashboard" className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('nav.toDashboard')}</Link>;

  const [res, cities] = await Promise.all([getMyListingAction(id), getPublicCitiesWithSubCities()]);
  if (res.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/dashboard/listings/${id}/edit`);
  if (res.error) return <EmptyState as="h1" icon={Search} tone="muted" title={t('notFound.title')} body={t('notFound.body')} action={back} />;

  const { listing, media } = res.data;
  if (!isEditableInWizard(listing.status)) {
    return <EmptyState as="h1" icon={Lock} tone="muted" title={t('notEditable.title')} body={t('notEditable.body')} action={back} />;
  }
  const startStep = (WIZARD_STEPS as readonly string[]).includes(step ?? '') ? (step as WizardStep) : undefined;

  return (
    <Flag
      name="v2_listing_wizard"
      fallback={<EmptyState as="h1" icon={Smartphone} title={t('flagOff.title')} body={t('flagOff.body')} action={<OwnerAppCta canAskForLink={false} />} />}
    >
      <ListingWizard
        cities={cities}
        initial={{
          id: listing.id,
          status: listing.status,
          rejection_reason: listing.rejection_reason,
          values: fromDetail(listing),
          photos: media.filter((m) => m.media_type === 'image').map((m) => ({ id: m.id, storage_url: m.storage_url, is_primary: m.is_primary, sort_order: m.sort_order })),
          startStep,
        }}
      />
    </Flag>
  );
}
