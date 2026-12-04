import { exportRevenueCsvAction, getRevenueReportAction } from '@Gezalink/api/modules/billing/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { CsvButton } from '@/components/finance/CsvButton';
import { RevenueView } from '@/components/finance/RevenueView';
import { parseBucket, revenueRange } from '@/lib/finance';

export const metadata = { title: 'Revenue | Gezalink Portal' };

export default async function RevenuePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; bucket?: string }> }) {
  const sp = await searchParams;
  const bucket = parseBucket(sp.bucket);
  const { from, to, fromDay, toDay } = revenueRange(sp.from, sp.to);
  const input = { from, to, bucket };
  const report = await getRevenueReportAction(input);
  if (report.error) {
    return <BillingUnavailable what="The revenue report" code={report.error.message === 'invalid_range' ? 'VALIDATION_ERROR' : report.error.code} />;
  }
  const exportCsv = async () => {
    'use server';
    return exportRevenueCsvAction(input);
  };
  return (
    <BillingPage title="Revenue" subtitle="What was confirmed, by product and period, and what is still outstanding.">
      <div className="flex justify-end">
        <CsvButton label="Export as CSV" load={exportCsv} />
      </div>
      <RevenueView report={report.data} fromDay={fromDay} toDay={toDay} />
    </BillingPage>
  );
}
