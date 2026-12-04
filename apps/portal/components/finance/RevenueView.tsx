import Link from 'next/link';
import type { RevenueReport } from '@Gezalink/api/modules/billing';

import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { day, minus, money, type Bucket } from '@/lib/finance';
import { Empty, Stat, inputClass } from './finance-bits';

const BASE = '/admin/revenue';
const BUCKETS: { key: Bucket; label: string }[] = [
  { key: 'month', label: 'By month' },
  { key: 'day', label: 'By day' },
  { key: 'all', label: 'Whole period' },
];

/**
 * Revenue by product and period (spec monetization §8). Money counts the day Finance confirms it, in Addis Ababa days. Line amounts
 * are the VAT-inclusive price times the quantity: VAT is taken out once per order, so the exact net, VAT and total are the order
 * figures in the tiles above the table, not a sum of the lines.
 */
export function RevenueView({ report, fromDay, toDay }: { report: RevenueReport; fromDay: string; toDay: string }) {
  const s = report.summary;
  const netText = minus(s.total, s.refunded_total);
  const link = (b: Bucket) => `${BASE}?from=${fromDay}&to=${toDay}&bucket=${b}`;
  return (
    <div className="space-y-6">
      <form action={BASE} method="get" className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">From</span>
          <input type="date" name="from" defaultValue={fromDay} className={inputClass} required />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">To (inclusive)</span>
          <input type="date" name="to" defaultValue={toDay} className={inputClass} required />
        </label>
        <input type="hidden" name="bucket" value={report.bucket} />
        <Button type="submit">Show</Button>
        <nav className="ml-auto flex gap-2" aria-label="Group rows">
          {BUCKETS.map((b) => (
            <Link
              key={b.key}
              href={link(b.key)}
              aria-current={report.bucket === b.key ? 'page' : undefined}
              className={`inline-flex h-8 items-center rounded-full border px-3 text-sm ${report.bucket === b.key ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted'}`}
            >
              {b.label}
            </Link>
          ))}
        </nav>
      </form>

      <section aria-label="Totals" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Confirmed (ETB, incl. VAT)" value={money(s.total)} hint={`${s.confirmed_orders} orders`} />
        <Stat label="of which VAT" value={money(s.vat_amount)} hint={`Net of VAT ${money(s.subtotal)}`} />
        <Stat label="Refunded in the period" value={money(s.refunded_total)} hint={`${s.refunded_orders} orders`} tone={s.refunded_orders > 0 ? 'danger' : 'neutral'} />
        <Stat label="Confirmed less refunded" value={netText} hint="Orders confirmed in the period, less refunds made in it" />
      </section>
      <section aria-label="Outstanding" className="grid gap-3 sm:grid-cols-2">
        <Stat label="Receipts waiting for Finance (now)" value={money(s.awaiting_review_total)} hint={`${s.awaiting_review_orders} orders`} />
        <Stat label="Orders waiting for the buyer to pay (now)" value={money(s.awaiting_payment_total)} hint={`${s.awaiting_payment_orders} orders`} />
      </section>

      {report.rows.length === 0 ? (
        <Empty title="No confirmed orders in this period" body="Pick a wider range." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{report.bucket === 'all' ? 'Period' : report.bucket === 'day' ? 'Day' : 'Month'}</TableHead>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead className="text-right">Units</TableHead>
                <TableHead className="text-right">Gross (ETB)</TableHead>
                <TableHead className="text-right">Refunded</TableHead>
                <TableHead className="text-right">Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((r) => (
                <TableRow key={`${r.bucket}|${r.product_code}`}>
                  <TableCell className="whitespace-nowrap text-sm">{r.bucket === 'all' ? `${day(report.from)} → ${toDay}` : r.bucket}</TableCell>
                  <TableCell>
                    <span className="block text-sm">{r.product_name}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{r.product_code}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.orders}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.units}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{Number(r.refunded_gross) > 0 ? money(r.refunded_gross) : '—'}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{money(r.net)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
