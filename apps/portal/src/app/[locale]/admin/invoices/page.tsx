import { getMyProfile } from '@Gezalink/api';
import { exportInvoicesCsvAction, getCompanyProfileAction, listInvoicesAction } from '@Gezalink/api/modules/billing/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { CompanyProfileForm } from '@/components/finance/CompanyProfileForm';
import { CsvButton } from '@/components/finance/CsvButton';
import { InvoicesView } from '@/components/finance/InvoicesView';
import { PAGE_SIZE, addisStart, parsePage } from '@/lib/finance';

export const metadata = { title: 'Invoices | Gezalink Portal' };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string; from?: string; to?: string; page?: string }> }) {
  const sp = await searchParams;
  const q = (sp.q ?? '').trim().slice(0, 80);
  const from = sp.from && addisStart(sp.from) ? sp.from : '';
  const to = sp.to && addisStart(sp.to) ? sp.to : '';
  const page = parsePage(sp.page);
  // the page's `to` day is inclusive, the service's is exclusive: the start of the next day
  const toExclusive = to ? new Date(new Date(addisStart(to)!).getTime() + 86_400_000).toISOString() : undefined;
  const range = { q: q || undefined, from: from ? addisStart(from)! : undefined, to: toExclusive };

  const [list, seller, me] = await Promise.all([
    listInvoicesAction({ ...range, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    getCompanyProfileAction(),
    getMyProfile(),
  ]);
  if (list.error) return <BillingUnavailable what="The invoices" code={list.error.code} />;
  const exportCsv = async () => {
    'use server';
    return exportInvoicesCsvAction(range);
  };
  return (
    <BillingPage title="Invoices" subtitle="Tax invoices, numbered without gaps. One is issued when a payment is confirmed.">
      <div className="flex justify-end">
        <CsvButton label="Export these as CSV" load={exportCsv} />
      </div>
      <InvoicesView data={list.data} q={q} from={from} to={to} page={page} />
      {seller.data ? <CompanyProfileForm seller={seller.data} canEdit={me.data?.role === 'admin'} /> : null}
    </BillingPage>
  );
}
