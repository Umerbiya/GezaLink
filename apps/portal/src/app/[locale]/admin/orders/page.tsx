import { listOrdersAction } from '@Gezalink/api/modules/billing/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { OrdersView } from '@/components/finance/OrdersView';
import { PAGE_SIZE, parseOrderStatus, parsePage } from '@/lib/finance';

export const metadata = { title: 'Orders | Gezalink Portal' };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; page?: string }> }) {
  const sp = await searchParams;
  const status = parseOrderStatus(sp.status);
  const q = (sp.q ?? '').trim().slice(0, 80);
  const page = parsePage(sp.page);
  const res = await listOrdersAction({ status, q: q || undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  if (res.error) return <BillingUnavailable what="The orders" code={res.error.code} />;
  return (
    <BillingPage title="Orders" subtitle="Every order in every state. Open one to see its receipts and decide.">
      <OrdersView rows={res.data.rows} total={res.data.total} status={status} q={q} page={page} />
    </BillingPage>
  );
}
