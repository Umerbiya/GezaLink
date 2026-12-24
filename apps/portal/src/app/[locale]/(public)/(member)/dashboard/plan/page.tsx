import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getMyPlanAction } from '@Gezalink/api/modules/billing/actions';
import { getPricing } from '@Gezalink/api/public/pricing';
import { isBillingEnforced } from '@Gezalink/api/modules/admin';
import { PlanView } from '@/components/plan/plan-view';
import { isFlagEnabled } from '@/lib/flags';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'plan' });
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

/** The signed-in user's plan (S4.6): what it is, what is used, when it renews, what to pay, and the ways to change or stop it. */
export default async function MyPlanPage({ params }: { params: Promise<{ locale: string }> }) {
  // dec-8 M6: the plan screens are dark with the billing kill switch or the subscriptions release off (the services refuse too).
  if (!(await isFlagEnabled('v2_billing')) || !(await isFlagEnabled('v2_subscriptions'))) notFound();
  const { locale } = await params;
  const [mine, pricing, feesCharged] = await Promise.all([getMyPlanAction(), getPricing(), isBillingEnforced()]);
  if (mine.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/dashboard/plan`);
  if (mine.error) throw new Error(`my plan: ${mine.error.message}`);
  return <PlanView plan={mine.data} plans={pricing.error ? [] : pricing.data.plans} feesCharged={feesCharged} />;
}
