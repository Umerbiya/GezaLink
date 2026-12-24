import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Tags } from 'lucide-react';
import { getMyPlanAction } from '@Gezalink/api/modules/billing/actions';
import { getPricing } from '@Gezalink/api/public/pricing';
import { getPublicAuthState } from '@Gezalink/api/public/member-account';
import { isBillingEnforced } from '@Gezalink/api/modules/admin';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState, PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { PricingView } from '@/components/plan/pricing-view';
import { isFlagEnabled } from '@/lib/flags';
import { pricingWords } from '@/lib/plan';
import { pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'pricing' });
  return { title: pageTitle(t('metaTitle')), description: t('metaDescription') };
}

/**
 * Plans and prices (S4.6): public, in both languages. A visitor sees what is on sale and at what price before signing up; a signed-in
 * user also sees which plan is theirs, so the card for it says so instead of offering to buy it again.
 */
export default async function PricingPage({ params }: { params: Promise<{ locale: string }> }) {
  // dec-8 M6: nothing to buy, so nothing to price, while the billing kill switch or the subscriptions release is off.
  if (!(await isFlagEnabled('v2_billing')) || !(await isFlagEnabled('v2_subscriptions'))) notFound();
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'pricing' });
  const [pricing, auth, feesCharged] = await Promise.all([getPricing(), getPublicAuthState(), isBillingEnforced()]);
  const words = pricingWords(feesCharged);
  const signedIn = Boolean(auth.userId);

  let current: { code: string; listing_quota: number | null } | null = null;
  if (signedIn) {
    const mine = await getMyPlanAction();
    const sub = mine.error ? null : mine.data.subscription;
    if (sub && (sub.status === 'active' || sub.status === 'past_due')) current = { code: sub.plan.code, listing_quota: sub.plan.listing_quota };
  }

  return (
    <PageContainer className="py-8 sm:py-12">
      <PageHeader title={t('title')} description={words.subtitleExtra ? `${t('subtitle')} ${t(words.subtitleExtra)}` : t('subtitle')} />
      <div className="mt-8">
        {pricing.error || pricing.data.plans.length === 0 ? (
          <EmptyState
            icon={Tags}
            tone="muted"
            title={t('emptyTitle')}
            body={t(words.emptyBody)}
            action={<Link href="/dashboard" className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('emptyAction')}</Link>}
          />
        ) : (
          <PricingView plans={pricing.data.plans} signedIn={signedIn} current={current} />
        )}
      </div>
    </PageContainer>
  );
}
