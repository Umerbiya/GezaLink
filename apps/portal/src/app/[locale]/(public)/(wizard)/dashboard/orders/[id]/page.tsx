import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Search } from 'lucide-react';
import { getPaymentInstructionsAction } from '@Gezalink/api/modules/billing/actions';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/marketplace/page-shell';
import { PaymentView } from '@/components/payment/payment-view';
import { plansOpen } from '@/lib/account-links';
import { getFlags } from '@/lib/flags';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'payment' });
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

/**
 * How to pay an order (S4.4; a posting fee, a boost or a plan): the order's reference, the company's bank accounts, and the receipt upload. The order is the
 * caller's own (row security); a stranger's id, or one that does not exist, reads back as not found.
 */
export default async function OrderPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  const t = await getTranslations({ locale, namespace: 'payment' });
  const res = await getPaymentInstructionsAction(id);
  if (res.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/dashboard/orders/${id}`);
  if (res.error) {
    return (
      <EmptyState
        as="h1" icon={Search} tone="muted" title={t('notFound.title')} body={t('notFound.body')}
        action={<Link href="/dashboard" className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('toDashboard')}</Link>}
      />
    );
  }
  return <PaymentView data={res.data} plansOpen={plansOpen(await getFlags())} />;
}
