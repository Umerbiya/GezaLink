import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { listMyOrdersAction } from '@Gezalink/api/modules/billing/actions';
import { OrdersView } from '@/components/orders/orders-view';
import { getAccountFlags } from '@/lib/billing-records';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'orders' });
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

/** The signed-in buyer's orders (dec-23 4.1). Open with billing on sale, and to anyone who already has an order. */
export default async function OrdersPage({ params }: { params: Promise<{ locale: string }> }) {
  if (!(await getAccountFlags()).billing_records) notFound();
  const { locale } = await params;
  const orders = await listMyOrdersAction();
  if (orders.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/dashboard/orders`);
  if (orders.error) throw new Error(`my orders: ${orders.error.message}`);
  return <OrdersView orders={orders.data} />;
}
