import Link from 'next/link';
import type { InvoicePage } from '@Gezalink/api/modules/billing';

import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PAGE_SIZE, day, money } from '@/lib/finance';
import { Empty, Pager, Pill, inputClass } from './finance-bits';
import { InvoiceDownloadButtons } from './InvoiceDownloadButtons';

const BASE = '/admin/invoices';

export function invoicesHref(q: string, from: string, to: string, page = 1) {
  const p = new URLSearchParams();
  if (q) p.set('q', q);
  if (from) p.set('from', from);
  if (to) p.set('to', to);
  if (page > 1) p.set('page', String(page));
  const s = p.toString();
  return s ? `${BASE}?${s}` : BASE;
}

/** Every invoice, newest first. Search by number, order reference, buyer or TIN; narrow by the day it was issued. */
export function InvoicesView({ data, q, from, to, page }: { data: InvoicePage; q: string; from: string; to: string; page: number }) {
  return (
    <div className="space-y-5">
      <form action={BASE} method="get" className="flex flex-wrap items-end gap-3">
        <label className="min-w-56 flex-1 space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Number, reference, buyer or TIN</span>
          <input name="q" defaultValue={q} className={inputClass} placeholder="GZ-INV-2026-000012" maxLength={80} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Issued from</span>
          <input type="date" name="from" defaultValue={from} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">to (inclusive)</span>
          <input type="date" name="to" defaultValue={to} className={inputClass} />
        </label>
        <Button type="submit">Filter</Button>
        {q || from || to ? <Link href={BASE} className="text-sm text-muted-foreground underline-offset-4 hover:underline">Clear</Link> : null}
      </form>

      {data.rows.length === 0 ? (
        <Empty title="No invoices" body={q || from || to ? 'Nothing matches this search.' : 'An invoice is issued when Finance confirms a payment.'} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Issued</TableHead>
                <TableHead>Buyer</TableHead>
                <TableHead>TIN</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead className="text-right">VAT</TableHead>
                <TableHead className="text-right">Total (ETB)</TableHead>
                <TableHead>PDF</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap font-mono text-xs font-semibold">
                    <Link href={`/admin/payments/${r.order_id}`} className="underline-offset-4 hover:underline">{r.number}</Link>
                    {r.refunded_at ? <span className="ml-2"><Pill tone="warning">Refunded</Pill></span> : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{day(r.issued_at)}</TableCell>
                  <TableCell>{r.buyer_name}</TableCell>
                  <TableCell className="font-mono text-xs">{r.buyer_tin ?? '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.subtotal)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.vat_amount)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{money(r.total)}</TableCell>
                  <TableCell>
                    {r.has_pdf ? <InvoiceDownloadButtons invoiceId={r.id} number={r.number} /> : <span className="text-xs text-muted-foreground">Being prepared</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={page} pageSize={PAGE_SIZE} total={data.total} hrefFor={(p) => invoicesHref(q, from, to, p)} />
    </div>
  );
}
