'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { verifyDeal, rejectDeal, type VerificationDetail } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { ArrowLeft, ChevronRight, ExternalLink, FileText, Loader2 } from 'lucide-react';

const humanize = (s: string) => s.replace(/_/g, ' ');

/** Supporting documents live in the public `media` bucket (same as listing photos). */
function docUrl(storageKey: string) {
  if (/^https?:\/\//.test(storageKey)) return storageKey;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/media/${storageKey}`;
}

export function VerificationDetailView({ deal, canVerify }: { deal: VerificationDetail; canVerify: boolean }) {
  const router = useRouter();
  const [reauthOpen, setReauthOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [pending, startTransition] = useTransition();

  const pendingReview = deal.verification_status === 'pending_financial_verification';

  const doReject = () => {
    if (!reason.trim()) { setMsg({ text: 'A reason is required.', type: 'error' }); return; }
    startTransition(async () => {
      const res = await rejectDeal(deal.id, reason.trim());
      if (res.error) { setMsg({ text: res.error.message, type: 'error' }); return; }
      setRejectOpen(false);
      router.push('/dashboard/finance/verifications');
    });
  };

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/dashboard/finance/verifications" className="hover:text-foreground transition-colors">
          Financial Verification
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground truncate max-w-[280px]">{deal.listing}</span>
      </nav>

      <div className="flex items-center gap-4">
        <Link href="/dashboard/finance/verifications" className="shrink-0">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground -ml-2"><ArrowLeft className="h-5 w-5" /></Button>
        </Link>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-foreground truncate">{deal.listing}</h1>
          <p className="text-sm text-muted-foreground">Closed by {deal.closer} · {new Date(deal.closed_at).toLocaleString()}</p>
        </div>
        <Badge variant="secondary" className={`ml-auto shrink-0 capitalize ${deal.verification_status === 'verified' ? 'text-emerald-500' : deal.verification_status === 'rejected' ? 'text-red-400' : 'text-amber-500'}`}>
          {humanize(deal.verification_status)}
        </Badge>
      </div>

      {msg && <p className={`text-sm ${msg.type === 'success' ? 'text-emerald-500' : 'text-red-400'}`}>{msg.text}</p>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-base">Deal closure</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <Meta label="Closing price" value={formatETB(deal.closing_price)} />
              <Meta label="Contract" value={deal.contract_type ?? '—'} />
              <Meta label="Payment method" value={humanize(deal.payment_channel ?? '—')} />
              <Meta label="Reference" value={deal.payment_reference ?? '—'} mono />
              <Meta label="Buyer/Tenant" value={deal.buyer_name ?? '—'} />
              <Meta label="Buyer phone" value={deal.buyer_phone ?? '—'} mono />
              <Meta label="Seller/Owner" value={deal.seller_name ?? '—'} />
              <Meta label="Seller phone" value={deal.seller_phone ?? '—'} mono />
              {deal.invoice_number && <Meta label="Invoice" value={deal.invoice_number} mono />}
              {deal.remarks && <div className="col-span-full"><Meta label="Remarks" value={deal.remarks} /></div>}
            </CardContent>
          </Card>

          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><FileText className="h-4 w-4" /> Documents ({deal.documents.length})</CardTitle></CardHeader>
            <CardContent className="space-y-1.5">
              {deal.documents.length === 0 ? <p className="text-sm text-muted-foreground">No documents attached.</p> :
                deal.documents.map((d) => (
                  <a
                    key={d.id}
                    href={docUrl(d.storage_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/40 transition-colors"
                  >
                    <span className="capitalize text-foreground flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-muted-foreground" /> {humanize(d.doc_type)}
                    </span>
                    <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                      {new Date(d.created_at).toLocaleDateString()} <ExternalLink className="h-3 w-3" />
                    </span>
                  </a>
                ))}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Commission distribution</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {deal.total_commission && (
                <div className="flex justify-between text-sm font-medium"><span>Total</span><span>{formatETB(deal.total_commission)}</span></div>
              )}
              {deal.distribution.map((d, i) => (
                <div key={i} className="flex justify-between text-sm text-muted-foreground">
                  <span className="capitalize">{humanize(d.type)} · {d.recipient}</span>
                  <span>{formatETB(d.amount)}</span>
                </div>
              ))}
            </CardContent>
          </Card>

          {canVerify && pendingReview && (
            <Card className="bg-card border-border shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Actions</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-muted-foreground">Verifying attests the closing price and payment reference were validated against bank records. Irreversible except via a reversal.</p>
                <Button onClick={() => setReauthOpen(true)} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white">Verify Payment</Button>
                <Button onClick={() => { setReason(''); setMsg(null); setRejectOpen(true); }} variant="outline" className="w-full border-red-500/40 text-red-400 hover:bg-red-500/10">Reject / request correction</Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <PasswordReentryDialog
        open={reauthOpen}
        onOpenChange={setReauthOpen}
        title="Verify payment"
        description="Re-enter your password to verify this deal. This issues the invoice and is irreversible except via a reversal."
        confirmLabel="Verify payment"
        onConfirmed={async () => {
          const res = await verifyDeal(deal.id);
          if (res.error) throw new Error(res.error.message);
          router.push('/dashboard/finance/verifications');
        }}
      />

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-red-400">Reject deal</DialogTitle>
            <DialogDescription>The closer is notified to correct and resubmit.</DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-2">
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Reason (price mismatch, invalid reference, docs missing…)" className="bg-card border-border" />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={doReject} disabled={pending} className="bg-red-600 hover:bg-red-700 text-white">
              {pending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`font-medium text-foreground ${mono ? 'font-mono text-xs' : 'capitalize'}`}>{value}</div>
    </div>
  );
}
