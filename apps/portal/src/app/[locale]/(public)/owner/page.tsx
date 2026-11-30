import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { BadgeCheck, Home, Smartphone, ShieldCheck } from 'lucide-react';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { getOwnerListings } from '@Gezalink/api/public/owner-listings';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { ManageInAppLink } from '@/components/marketplace/manage-in-app-link';
import { OwnerAppCta } from '@/components/marketplace/owner-app-cta';
import { EmptyState, PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { formatEtb, priceUnitForPurpose } from '@/lib/utils';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';
import { ownerStatusKey, ownerStatusVariant } from '@/lib/owner-listing-status';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'owner' });
  return { title: pageTitle(t('title')), robots: PRIVATE_ROBOTS };
}

export default async function OwnerPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'owner' });
  const { data: profile } = await getTenantProfile();
  // Lapsed session: hand off to the sign-in modal and come back here (audit A9).
  if (!profile) redirect(`/${locale}?signin=1&redirect=/owner`);

  // Not yet an owner — explain how to become one.
  if (!profile.is_owner) {
    const steps = [
      { icon: ShieldCheck, key: 'Verify' },
      { icon: Home, key: 'Add' },
      { icon: BadgeCheck, key: 'Publish' },
    ] as const;
    return (
      <PageContainer size="narrow" className="py-12 sm:py-16">
        <div className="text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-brand-light text-brand-text" aria-hidden>
            <Home className="size-6" />
          </span>
          <h1 className="mt-5 text-3xl font-bold heading-1">{t('ctaTitle')}</h1>
          <p className="mx-auto mt-3 max-w-prose leading-relaxed text-muted-foreground">{t('ctaBody')}</p>
        </div>
        <ol className="mt-10 grid gap-4 sm:grid-cols-3">
          {steps.map((s, i) => (
            <li key={s.key} className="rounded-2xl border border-border bg-card p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="grid size-10 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
                  <s.icon className="size-5" />
                </span>
                <span className="text-sm font-semibold tabular-nums text-gold-text" aria-hidden>0{i + 1}</span>
              </div>
              <p className="mt-4 font-semibold">{t(`step${s.key}Title`)}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t(`step${s.key}Body`)}</p>
            </li>
          ))}
        </ol>
        <div className="mt-8 rounded-2xl border border-brand/20 bg-brand-light/60 p-5 text-center sm:p-6">
          <p className="flex items-start justify-center gap-3 text-start text-sm leading-relaxed text-foreground/85">
            <Smartphone className="mt-0.5 size-5 shrink-0 text-brand-text" aria-hidden />
            {t('appNote')}
          </p>
          <div className="mt-5 flex justify-center">
            <OwnerAppCta />
          </div>
          <Link
            href="/company/about#verification"
            className={buttonVariants({ variant: 'brand-link', size: 'md', className: 'mt-3' })}
          >
            {t('howVerificationWorks')}
          </Link>
        </div>
      </PageContainer>
    );
  }

  const { data: listings } = await getOwnerListings();
  const items = listings ?? [];

  return (
    <PageContainer className="max-w-5xl py-8 lg:py-12">
      <PageHeader title={t('myProperties')} description={t('manageInAppNote')} />

      {items.length === 0 ? (
        <EmptyState
          className="mt-8"
          icon={Home}
          title={t('noProperties')}
          body={t('noPropertiesBody')}
        />
      ) : (
        <ul className="mt-8 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          {items.map((l) => {
            const statusKey = ownerStatusKey(l.status, l.rejection_reason);
            return (
              <li key={l.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{l.title}</p>
                  <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">
                    {formatEtb(String(l.price), priceUnitForPurpose(l.purpose))}
                  </p>
                  {l.status === 'draft' && l.rejection_reason?.trim() && (
                    <p className="mt-1.5 text-xs text-danger-text">{t('changesRequestedNote', { reason: l.rejection_reason })}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {l.is_boosted && <Badge variant="warning">{t('featured')}</Badge>}
                  <Badge variant={ownerStatusVariant(l.status, l.rejection_reason)}>
                    {statusKey ? t(statusKey) : l.status}
                  </Badge>
                  {l.status === 'active' && (
                    <Link href={`/listings/${l.id}`} className={buttonVariants({ variant: 'brand-link', size: 'md' })}>
                      {t('view')}
                    </Link>
                  )}
                  <ManageInAppLink listingId={l.id} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </PageContainer>
  );
}
