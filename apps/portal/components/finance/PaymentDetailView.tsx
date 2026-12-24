'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, ExternalLink, FileText, Loader2, ZoomIn } from 'lucide-react';
import { confirmPaymentAction, refundOrderAction, rejectPaymentAction } from '@Gezalink/api/modules/billing/actions';
import type { PaymentDetail, ReceiptView } from '@Gezalink/api/modules/billing';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { billingErrorText } from '@/lib/billing';
import { NOTE_MAX, REJECT_REASONS, money, rejectProblem, when } from '@/lib/finance';
import { InvoiceDownloadButtons } from './InvoiceDownloadButtons';
import { OrderStatusPill, Pill, SlaPill, inputClass } from './finance-bits';

type Kind = 'confirm' | 'reject' | 'clearer' | 'refund' | null;

function ReceiptCard({ receipt, onZoom }: { receipt: ReceiptView; onZoom: () => void }) {
  return (
    <li className="flex gap-3 rounded-lg border border-border p-3">
      <div className="h-24 w-20 shrink-0 overflow-hidden rounded-md bg-muted">
        {receipt.url && receipt.file_kind === 'image' ? (
          <button type="button" onClick={onZoom} className="group relative h-full w-full" aria-label="Zoom into the receipt">
            {/* a presigned, expiring URL: next/image would only proxy it */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={receipt.url} alt={`Receipt from ${receipt.payer_name}`} className="h-full w-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/40 group-hover:opacity-100">
              <ZoomIn className="h-5 w-5" aria-hidden />
            </span>
          </button>
        ) : (
          <span className="flex h-full w-full items-center justify-center text-muted-foreground">
            <FileText className="h-6 w-6" aria-hidden />
          </span>
        )}
      </div>
      <dl className="min-w-0 flex-1 space-y-0.5 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <dt className="sr-only">Payer</dt>
          <dd className="font-medium">{receipt.payer_name}</dd>
          {receipt.flagged_duplicate ? (
            <Pill tone="danger">
              <AlertTriangle className="h-3 w-3" aria-hidden /> Duplicate file
            </Pill>
          ) : null}
        </div>
        <div className="text-muted-foreground">
          <dt className="inline">Paid </dt>
          <dd className="inline">{when(receipt.paid_at)}</dd>
          {receipt.payer_bank ? <span> · {receipt.payer_bank}</span> : null}
        </div>
        {receipt.bank_reference ? (
          <div className="text-muted-foreground">
            <dt className="inline">Bank reference </dt>
            <dd className="inline font-mono">{receipt.bank_reference}</dd>
          </div>
        ) : null}
        <div className="text-xs text-muted-foreground">Uploaded {when(receipt.uploaded_at)} · attempt {receipt.payment_status}</div>
        {receipt.url ? (
          <a href={receipt.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline">
            Open the file <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        ) : (
          <p className="text-xs text-red-600 dark:text-red-400">The file could not be signed. Try again in a moment.</p>
        )}
      </dl>
    </li>
  );
}

const DIALOG: Record<Exclude<Kind, null>, { title: string; body: string; cta: string }> = {
  confirm: {
    title: 'Confirm this payment?',
    body: 'Only confirm once the transfer is in the bank statement with this order\'s reference and the right amount. The buyer receives what they bought and an invoice with the next number. This cannot be undone, only refunded.',
    cta: 'Confirm payment',
  },
  reject: { title: 'Reject this receipt', body: 'The buyer is told why and can upload a new receipt before the order expires.', cta: 'Reject receipt' },
  clearer: { title: 'Ask for a clearer receipt', body: 'The buyer is told the receipt cannot be read and can upload a new one before the order expires.', cta: 'Ask for a new receipt' },
  refund: {
    title: 'Refund this order?',
    body: 'Unused stock bought by this order is taken back, a refund is recorded and the invoice is marked refunded (its number stays). The money itself goes back outside this system.',
    cta: 'Refund order',
  },
};

export function PaymentDetailView({ detail }: { detail: PaymentDetail }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<Kind>(null);
  const [reason, setReason] = useState<string>(REJECT_REASONS[0].code);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<ReceiptView | null>(null);
  const [zoomed, setZoomed] = useState(false);

  const { order } = detail;
  const reviewing = order.status === 'payment_submitted';
  const refundable = order.status === 'confirmed';
  const dlg = kind ? DIALOG[kind] : null;

  const close = () => {
    setKind(null);
    setError(null);
    setNote('');
  };

  const submit = () => {
    if (!kind) return;
    setError(null);
    if (kind === 'reject') {
      const bad = rejectProblem(reason, note);
      if (bad) return setError(billingErrorText(bad));
    }
    start(async () => {
      const res =
        kind === 'confirm'
          ? await confirmPaymentAction({ orderId: order.id })
          : kind === 'refund'
            ? await refundOrderAction({ orderId: order.id, note: note.trim() || undefined })
            : await rejectPaymentAction({
                orderId: order.id,
                reasonCode: kind === 'clearer' ? 'unreadable_receipt' : reason,
                note: note.trim() || undefined,
              });
      if (res.error) return setError(billingErrorText(res.error));
      close();
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      <Link href="/admin/payments" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Payments
      </Link>

      <header className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-2xl font-bold tracking-widest">{order.reference}</h1>
        <OrderStatusPill status={order.status} />
        {detail.sla && detail.waiting_minutes != null ? <SlaPill minutes={detail.waiting_minutes} sla={detail.sla} /> : null}
        <span className="text-sm text-muted-foreground">
          {detail.user_name} · opened {when(order.created_at)}
        </span>
      </header>

      {detail.duplicates.length > 0 ? (
        <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm">
          <p className="flex items-center gap-2 font-medium text-red-700 dark:text-red-300">
            <AlertTriangle className="h-4 w-4" aria-hidden /> The same receipt file is attached to {detail.duplicates.length === 1 ? 'another order' : `${detail.duplicates.length} other orders`}
          </p>
          <ul className="mt-2 space-y-1">
            {detail.duplicates.map((d) => (
              <li key={d.order_id}>
                <Link href={`/admin/payments/${d.order_id}`} className="font-mono font-semibold underline-offset-4 hover:underline">
                  {d.reference}
                </Link>{' '}
                · {d.user_name} · {money(d.total)} ETB · {d.status.replace(/_/g, ' ')}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">A repeated file is not proof of fraud (a buyer may resend a proof after a rejection). Check the bank statement before you decide.</p>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Order</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <ul className="divide-y divide-border">
                {detail.lines.map((l) => (
                  <li key={l.item_id} className="flex items-start justify-between gap-4 py-2 text-sm">
                    <div>
                      <p className="font-medium">{l.product_name}</p>
                      {l.listing_title ? <p className="text-xs text-muted-foreground">For: {l.listing_title} <ListingRefText value={l.listing_reference} /></p> : null}
                      {l.action ? <p className="text-xs text-muted-foreground">Plan {l.action}{l.plan_name ? ` · ${l.plan_name}` : ''}</p> : null}
                    </div>
                    <p className="whitespace-nowrap tabular-nums">
                      {l.quantity} × {money(l.unit_amount)}
                    </p>
                  </li>
                ))}
              </ul>
              <dl className="ml-auto max-w-xs space-y-1 text-sm">
                <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal (excl. VAT)</dt><dd className="tabular-nums">{money(order.subtotal)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted-foreground">VAT</dt><dd className="tabular-nums">{money(order.vat_amount)}</dd></div>
                <div className="flex justify-between border-t border-border pt-1 font-semibold"><dt>Total to find in the bank (ETB)</dt><dd className="tabular-nums">{money(order.total)}</dd></div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Receipts</CardTitle>
            </CardHeader>
            <CardContent>
              {detail.receipts.length === 0 ? (
                <p className="text-sm text-muted-foreground">The buyer has not uploaded a receipt.</p>
              ) : (
                <ul className="space-y-3">
                  {detail.receipts.map((r) => (
                    <ReceiptCard key={r.receipt_id} receipt={r} onZoom={() => { setZoom(r); setZoomed(false); }} />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>This buyer&rsquo;s other orders</CardTitle>
            </CardHeader>
            <CardContent>
              {detail.history.length === 0 ? (
                <p className="text-sm text-muted-foreground">This is their first order.</p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {detail.history.map((h) => (
                    <li key={h.order_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <Link href={`/admin/payments/${h.order_id}`} className="font-mono font-semibold underline-offset-4 hover:underline">{h.reference}</Link>
                      <span className="text-muted-foreground">{when(h.created_at)}</span>
                      <span className="tabular-nums">{money(h.total)} ETB</span>
                      <span>{h.status.replace(/_/g, ' ')}</span>
                      <span className="text-xs text-muted-foreground">{h.invoice_number ?? ''}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Decision</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {reviewing ? (
                <>
                  <Button className="w-full" disabled={pending} onClick={() => setKind('confirm')}>Confirm payment</Button>
                  <Button className="w-full" variant="outline" disabled={pending} onClick={() => setKind('clearer')}>Ask for a clearer receipt</Button>
                  <Button className="w-full" variant="destructive" disabled={pending} onClick={() => setKind('reject')}>Reject receipt…</Button>
                </>
              ) : refundable ? (
                <Button className="w-full" variant="destructive" disabled={pending} onClick={() => setKind('refund')}>Refund order…</Button>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {order.status === 'rejected'
                    ? `Rejected${order.rejection_reason ? `: ${order.rejection_reason.replace(/_/g, ' ')}` : ''}. The buyer can upload a new receipt.`
                    : 'Nothing to decide on this order.'}
                </p>
              )}
              <p className="text-xs text-muted-foreground">You cannot decide an order you placed yourself.</p>
            </CardContent>
          </Card>

          {detail.invoice ? (
            <Card>
              <CardHeader>
                <CardTitle>Invoice</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="font-mono font-semibold">{detail.invoice.number}</p>
                <p className="text-muted-foreground">Issued {when(detail.invoice.issued_at)}{detail.invoice.refunded_at ? ' · refunded' : ''}</p>
                <InvoiceDownloadButtons invoiceId={detail.invoice.id} number={detail.invoice.number} disabled={!detail.invoice.has_pdf} />
                {!detail.invoice.has_pdf ? <p className="text-xs text-muted-foreground">The PDF is still being prepared.</p> : null}
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>

      <Dialog open={kind !== null} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-w-md">
          {dlg ? (
            <>
              <DialogHeader>
                <DialogTitle>{dlg.title}</DialogTitle>
                <DialogDescription>{dlg.body}</DialogDescription>
              </DialogHeader>
              {kind === 'reject' ? (
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">Reason</span>
                  <select value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass}>
                    {REJECT_REASONS.map((r) => (
                      <option key={r.code} value={r.code}>{r.label}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              {kind !== 'confirm' ? (
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {kind === 'refund' ? 'Note for the record (for example the bank reference of the refund)' : 'Note to the buyer'}
                    {kind === 'reject' && REJECT_REASONS.find((r) => r.code === reason)?.needsNote ? ' (required)' : ' (optional)'}
                  </span>
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={NOTE_MAX} className="resize-none" />
                </label>
              ) : null}
              {error ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={close} disabled={pending}>Cancel</Button>
                <Button variant={kind === 'confirm' ? 'default' : 'destructive'} onClick={submit} disabled={pending}>
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} {dlg.cta}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={zoom !== null} onOpenChange={(o) => { if (!o) setZoom(null); }}>
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-hidden">
          <DialogHeader>
            <DialogTitle>Receipt from {zoom?.payer_name}</DialogTitle>
            <DialogDescription>Click the picture to zoom in or out. Compare the amount, the date and the reference with the bank statement.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[70vh] overflow-auto rounded-md bg-muted">
            {zoom?.url ? (
              <button type="button" onClick={() => setZoomed((z) => !z)} className={zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'} aria-label={zoomed ? 'Zoom out' : 'Zoom in'}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={zoom.url} alt={`Receipt from ${zoom.payer_name}`} className={zoomed ? 'max-w-none w-[220%]' : 'mx-auto max-h-[68vh] w-auto'} />
              </button>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
