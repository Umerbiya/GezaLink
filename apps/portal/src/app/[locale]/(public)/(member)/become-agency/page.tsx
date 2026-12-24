import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ExternalLink } from 'lucide-react';
import { getMyAgencyAction } from '@Gezalink/api/modules/identity/actions';
import { getPublicSubCities } from '@Gezalink/api/public/search';
import { Link } from '@/i18n/navigation';
import { AgencyForm } from '@/components/agency/agency-form';
import { emptyAgency } from '@/lib/agency';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { PageHeader } from '@/components/marketplace/page-shell';
import { getFlags } from '@/lib/flags';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'agencyForm' });
  return { title: pageTitle(t('title')), robots: PRIVATE_ROBOTS };
}

export default async function BecomeAgencyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'agencyForm' });
  const [mine, subCities] = await Promise.all([getMyAgencyAction(), getPublicSubCities()]);
  if (mine.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/become-agency`);
  // A failed read is not "no agency": offering the create form then would be wrong.
  if (mine.error) {
    return (
      <div className="max-w-3xl">
        <PageHeader title={t('title')} />
        <Alert variant="destructive" role="alert" className="mt-6"><AlertDescription>{t('loadError')}</AlertDescription></Alert>
      </div>
    );
  }
  const agency = mine.data;
  const flags = await getFlags();

  return (
    <div className="max-w-3xl">
      <PageHeader
        title={agency ? t('editTitle') : t('title')}
        description={agency ? undefined : t('intro')}
        actions={agency ? (
          <Link href={`/agencies/${agency.slug}`} className={buttonVariants({ variant: 'outline', size: 'md' })}>
            <ExternalLink aria-hidden /> {t('viewPage')}
          </Link>
        ) : undefined}
      />
      <div className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <AgencyForm
          showLicence={flags.v2_verification === true}
          mode={agency ? 'edit' : 'create'}
          subCities={subCities}
          initial={agency ? {
            business_name: agency.business_name, slug: agency.slug, about_en: agency.about_en ?? '', about_am: agency.about_am ?? '',
            office_address: agency.office_address ?? '', sub_city_id: agency.sub_city_id ?? '', office_phone: agency.office_phone ?? '',
            website: agency.website ?? '', languages: agency.languages, logo_key: agency.logo_key, cover_key: agency.cover_key,
          } : emptyAgency()}
        />
      </div>
    </div>
  );
}
