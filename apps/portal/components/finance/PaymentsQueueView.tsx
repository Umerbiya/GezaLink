import Link from 'next/link';
import { AlertTriangle, CircleCheck } from 'lucide-react';
import { PAYMENT_SLA_HOURS, type FinanceQueuePage } from '@Gezalink/api/modules/billing';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PAGE_SIZE, money, when } from '@/lib/finance';
import { Empty, Pager, Pill, SlaPill, Stat } from './finance-bits';

const BASE = '/admin/payments';

/**
 * The Finance queue (spec monetization §8): orders with a receipt waiting, the longest-waiting first. Each row shows the reference,
 * the buyer, what the order buys, the total, whether the receipt file was seen on another order, and how long it has waited against
 * the SLA. The row opens the detail, where Finance confirms or rejects.
 */
export function PaymentsQueueView({ queue, page }: { queue: FinanceQueuePage; page: number }) {
  const late = queue.rows.filter((r) => r.sla === 'late').length;
  const flagged = queue.rows.filter((r) => r.latest_receipt_flagged).length;
  const oldest = queue.rows[0];
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Receipts to check" value={queue.total} />
        <Stat label={`Late (over ${PAYMENT_SLA_HOURS} h)`} value={late} tone={late > 0 ? 'danger' : 'neutral'} hint={late > 0 ? 'On this page' : undefined} />
        <Stat label="Receipt seen on another order" value={flagged} tone={flagged > 0 ? 'danger' : 'neutral'} hint={flagged > 0 ? 'On this page' : undefined} />
      </div>

      {queue.rows.length === 0 ? (
        <Empty title="Nothing to check" body="Every receipt has a decision. New ones appear here as buyers upload them." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Buyer</TableHead>
                <TableHead>Order</TableHead>
                <TableHead className="text-right">Total (ETB)</TableHead>
                <TableHead>Receipt</TableHead>
                <TableHead>Waiting</TableHead>
                <TableHead className="sr-only">Open</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queue.rows.map((r) => (
                <TableRow key={r.order_id}>
                  <TableCell className="font-mono text-sm font-semibold tracking-wider">{r.reference}</TableCell>
                  <TableCell>{r.user_name}</TableCell>
                  <TableCell className="max-w-xs text-sm text-muted-foreground">
                    <span className="line-clamp-2">{r.items_summary ?? '—'}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.total)}</TableCell>
                  <TableCell>
                    <span className="flex flex-col gap-1">
                      <span className="text-xs text-muted-foreground">{when(r.submitted_at)}</span>
                      {r.latest_receipt_flagged ? (
                        <Pill tone="danger" title="The same file is attached to another order">
                          <AlertTriangle className="h-3 w-3" aria-hidden /> Duplicate file
                        </Pill>
                      ) : null}
                    </span>
                  </TableCell>
                  <TableCell>
                    <SlaPill minutes={r.waiting_minutes} sla={r.sla} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Link href={`${BASE}/${r.order_id}`} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                      Review<span className="sr-only"> order {r.reference}</span>
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {oldest && late === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CircleCheck className="h-3.5 w-3.5" aria-hidden /> Nothing past the {PAYMENT_SLA_HOURS} hour target.
        </p>
      ) : null}
      <Pager page={page} pageSize={PAGE_SIZE} total={queue.total} hrefFor={(p) => (p > 1 ? `${BASE}?page=${p}` : BASE)} />
    </div>
  );
}
