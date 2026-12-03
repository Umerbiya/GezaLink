import { redirect } from 'next/navigation';
import { getSubmitPlanAction } from '@Gezalink/api/modules/listings/actions';

export const dynamic = 'force-dynamic';

/**
 * A listing waiting for payment, from the dashboard (S4.4): forwards to its open order's payment screen. A listing that is not
 * waiting (paid since, cancelled, someone else's) goes back to the dashboard, which says where it stands.
 */
export default async function PayListingPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  const plan = await getSubmitPlanAction(id);
  if (plan.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/dashboard/listings/${id}/pay`);
  if (!plan.error && plan.data.mode === 'awaiting_payment' && plan.data.order) redirect(`/${locale}/dashboard/orders/${plan.data.order.id}`);
  redirect(`/${locale}/dashboard`);
}
