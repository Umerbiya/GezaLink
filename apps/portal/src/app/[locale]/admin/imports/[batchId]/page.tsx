import { notFound } from 'next/navigation';
import { getImportBatchAction, listImportRowsAction } from '@Gezalink/api/modules/imports/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { BatchActions } from '@/components/imports/BatchActions';
import { BatchHeader, ImportsOff, RowsTable } from '@/components/imports/ImportViews';
import { SheetPanel } from '@/components/imports/SheetPanel';
import { parsePage } from '@/lib/finance';
import { ROWS_PAGE_SIZE, batchControls, commitBlocker, isFeatureOff, parseOutcome } from '@/lib/imports-console';

export const metadata = { title: 'Import | Gezalink Portal' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ImportBatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ batchId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { batchId } = await params;
  if (!UUID.test(batchId)) notFound();
  const raw = await searchParams;
  const page = parsePage(raw.page);
  const outcome = parseOutcome(raw.outcome);

  const batchRes = await getImportBatchAction(batchId);
  if (batchRes.error) {
    if (isFeatureOff(batchRes.error)) return <ImportsOff />;
    if (batchRes.error.code === 'NOT_FOUND') notFound();
    return <BillingUnavailable what="This import" code={batchRes.error.code} />;
  }
  const batch = batchRes.data;

  const rowsRes = await listImportRowsAction({ batch_id: batchId, outcome, limit: ROWS_PAGE_SIZE, offset: (page - 1) * ROWS_PAGE_SIZE });
  if (rowsRes.error) return <BillingUnavailable what="The rows" code={rowsRes.error.code} />;

  const controls = batchControls(batch.status, batch.counts);
  const blocker = commitBlocker(batch.status, batch.counts);
  const writable = (batch.counts.rows.new ?? 0) + (batch.counts.rows.updated ?? 0);
  const filter = outcome ? `&outcome=${outcome}` : '';

  return (
    <BillingPage title={batch.label ?? batch.business_name ?? 'Import'} subtitle="Check what the sheet would do before anything is created. Nothing here submits, bills, boosts or publishes a listing.">
      <BatchHeader batch={batch} activeOutcome={outcome} />
      <SheetPanel batchId={batch.id} fileName={batch.file_name} disabled={!controls.canEditSheet} />
      {blocker && batch.status === 'draft' ? <p className="text-sm text-muted-foreground">{blocker}</p> : null}
      <RowsTable
        batchId={batch.id}
        items={rowsRes.data.items}
        total={rowsRes.data.total}
        page={page}
        hrefFor={(p) => `/admin/imports/${batch.id}?page=${p}${filter}`}
        locked={batch.status !== 'draft'}
      />
      <BatchActions batchId={batch.id} controls={controls} counts={batch.counts} writable={writable} />
    </BillingPage>
  );
}
