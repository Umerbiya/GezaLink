import { getPaymentsQueueAction } from '@Gezalink/api/modules/billing/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { PaymentsQueueView } from '@/components/finance/PaymentsQueueView';
import { PAGE_SIZE, parsePage } from '@/lib/finance';

export const metadata = { title: 'Payments | Gezalink Portal' };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = parsePage((await searchParams).page);
  const queue = await getPaymentsQueueAction({ limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  if (queue.error) return <BillingUnavailable what="The payments queue" code={queue.error.code} />;
  return (
    <BillingPage title="Payments" subtitle="Receipts waiting for a decision, longest wait first. Match each transfer to its reference in the bank statement.">
      <PaymentsQueueView queue={queue.data} page={page} />
    </BillingPage>
  );
}
