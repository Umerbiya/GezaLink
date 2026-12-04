import Link from 'next/link';
import type { OrderListRow } from '@Gezalink/api/modules/billing';
import type { OrderStatusValue } from '@Gezalink/api/modules/billing';

import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ORDER_STATUSES, ORDER_STATUS_LABEL, PAGE_SIZE, money, when } from '@/lib/finance';
import { cn } from '@/lib/utils';
import { Empty, OrderStatusPill, Pager, inputClass } from './finance-bits';

const BASE = '/admin/orders';

function href(status: OrderStatusValue | undefined, q: string, page = 1) {
  const p = new URLSearchParams();
  if (status) p.set('status', status);
  if (q) p.set('q', q);
  if (page > 1) p.set('page', String(page));
  const s = p.toString();
  return s ? `${BASE}?${s}` : BASE;
}

/** Every order in any state: filter by status, search by reference or buyer. A row opens the payment page of its order. */
export function OrdersView({ rows, total, status, q, page }: { rows: OrderListRow[]; total: number; status: OrderStatusValue | undefined; q: string; page: number }) {
  const chip = 'inline-flex h-8 items-center rounded-full border px-3 text-sm';
  return (
    <div className="space-y-5">
      <form action={BASE} method="get" className="flex flex-wrap items-end gap-3">
        <label className="min-w-64 flex-1 space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Search by reference or buyer</span>
          <input name="q" defaultValue={q} className={inputClass} placeholder="K7M3PQ or a name" maxLength={80} />
        </label>
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <Button type="submit">Search</Button>
        {q ? <Link href={href(status, '')} className="text-sm text-muted-foreground underline-offset-4 hover:underline">Clear search</Link> : null}
      </form>

      <nav className="flex flex-wrap gap-2" aria-label="Filter by status">
        <Link href={href(undefined, q)} className={cn(chip, !status ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted')} aria-current={!status ? 'page' : undefined}>
          All
        </Link>
        {ORDER_STATUSES.map((s) => (
          <Link key={s} href={href(s, q)} className={cn(chip, status === s ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted')} aria-current={status === s ? 'page' : undefined}>
            {ORDER_STATUS_LABEL[s]}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <Empty title="No orders match" body={q || status ? 'Try another status or a different search.' : 'Orders appear here as buyers check out.'} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Buyer</TableHead>
                <TableHead>Order</TableHead>
                <TableHead className="text-right">Total (ETB)</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead>Invoice</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.order_id}>
                  <TableCell>
                    <Link href={`/admin/payments/${r.order_id}`} className="font-mono text-sm font-semibold tracking-wider underline-offset-4 hover:underline">{r.reference}</Link>
                  </TableCell>
                  <TableCell>{r.user_name}</TableCell>
                  <TableCell className="max-w-xs text-sm text-muted-foreground"><span className="line-clamp-2">{r.items_summary ?? '—'}</span></TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.total)}</TableCell>
                  <TableCell><OrderStatusPill status={r.status} /></TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{when(r.created_at)}</TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{r.invoice_number ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => href(status, q, p)} />
    </div>
  );
}
