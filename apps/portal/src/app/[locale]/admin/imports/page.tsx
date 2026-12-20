import Link from 'next/link';
import { listImportBatchesAction } from '@Gezalink/api/modules/imports/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { BatchesTable, ImportsOff } from '@/components/imports/ImportViews';
import { Pager } from '@/components/finance/finance-bits';
import { isFeatureOff } from '@/lib/imports-console';
import { parsePage } from '@/lib/finance';

export const metadata = { title: 'Imports | Gezalink Portal' };

const PAGE_SIZE = 25;

export default async function ImportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = parsePage((await searchParams).page);
  const res = await listImportBatchesAction({ limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  if (res.error) {
    if (isFeatureOff(res.error)) return <ImportsOff />;
    return <BillingUnavailable what="The imports" code={res.error.code} />;
  }

  return (
    <BillingPage
      title="Agent imports"
      subtitle="Bring an agency's listings in from a sheet. Each one is created as a draft owned by the agency, who reviews and submits it themselves."
    >
      <div>
        <Link href="/admin/imports/new" className="inline-flex h-9 items-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/80">
          Start an import
        </Link>
      </div>
      <BatchesTable items={res.data.items} />
      <Pager page={page} pageSize={PAGE_SIZE} total={res.data.total} hrefFor={(p) => `/admin/imports?page=${p}`} />
    </BillingPage>
  );
}
