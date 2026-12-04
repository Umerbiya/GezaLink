import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getPaymentDetailAction } from '@Gezalink/api/modules/billing/actions';

import { BillingUnavailable } from '@/components/billing/BillingPage';
import { PaymentDetailView } from '@/components/finance/PaymentDetailView';

export const metadata = { title: 'Review payment | Gezalink Portal' };

export default async function PaymentDetailPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  // A stray non-uuid segment is a 404, not a database error.
  if (!z.string().uuid().safeParse(orderId).success) notFound();
  const res = await getPaymentDetailAction(orderId);
  if (res.error?.message === 'order_not_found' || res.error?.code === 'NOT_FOUND') notFound();
  if (res.error) return <BillingUnavailable what="This payment" code={res.error.code} />;
  return (
    <div className="mx-auto max-w-7xl animate-in fade-in slide-in-from-bottom-4 py-2 duration-500">
      <PaymentDetailView detail={res.data} />
    </div>
  );
}
