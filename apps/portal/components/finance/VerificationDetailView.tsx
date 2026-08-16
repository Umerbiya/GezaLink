'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { verifyDeal, rejectDeal, verifyDealManualOverride, approveVarianceException, type VerificationDetail } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { AlertTriangle, ArrowLeft, ChevronRight, ExternalLink, FileText, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';

const humanize = (s: string) => s.replace(/_/g, ' ');

/** Supporting documents live in the public `media` bucket (same as listing photos). */
function docUrl(storageKey: string) {
  if (/^https?:\/\//.test(storageKey)) return storageKey;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/media/${storageKey}`;
}

export function VerificationDetailView({ deal, canVerify, isSuperAdmin, canApproveVariance }: { deal: VerificationDetail; canVerify: boolean; isSuperAdmin: boolean; canApproveVariance: boolean }) {
  const router = useRouter();
  const [reauthOpen, setReauthOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReauthOpen, setOverrideReauthOpen] = useState(false);
  const [varianceOpen, setVarianceOpen] = useState(false);
  const [varianceReauthOpen, setVarianceReauthOpen] = useState(false);
  const [varianceReason, setVarianceReason] = useState('');
  const [reason, setReason] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [pending, startTransition] = useTransition();

  const pendingReview = deal.verification_status === 'pending_financial_verification';
  // §10 commission-integrity hold: blocked from verifying until a city-admin+
  // supervisor clears it. `held` = actively blocking; once cleared the deal keeps
  // the approval note but is no longer held.
  const held = pendingReview && !!deal.integrity_hold && !deal.variance_approved_at;
  const varianceCleared = !!deal.variance_approved_at;

  const doReject = () => {
    if (!reason.trim()) { setMsg({ text: 'A reason is required.', type: 'error' }); return; }
    startTransition(async () => {
      const res = await rejectDeal(deal.id, reason.trim());
      if (res.error) { setMsg({ text: res.error.message, type: 'error' }); return; }
      setRejectOpen(false);
      router.push('/admin/finance/verifications');
    });
  };

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/admin/finance/verifications" className="hover:text-foreground transition-colors">
          Financial Verification
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground truncate max-w-[280px]">{deal.listing}</span>
      </nav>

      <div className="flex items-center gap-4">
        <Link href="/admin/finance/verifications" className="shrink-0">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground -ml-2"><ArrowLeft className="h-5 w-5" /></Button>
        </Link>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-foreground truncate">{deal.listing}</h1>
          <p className="text-sm text-muted-foreground">Closed by {deal.closer} · {new Date(deal.closed_at).toLocaleString()}</p>
        </div>
        <Badge variant="secondary" className={`ml-auto shrink-0 capitalize ${deal.verification_status === 'verified' ? 'text-emerald-500' : deal.verification_status === 'rejected' ? 'text-red-400' : 'text-amber-500'}`}>
          {humanize(deal.verification_status)}
        </Badge>
        {deal.verified_via === 'manual_override' && (
          <Badge variant="secondary" className="shrink-0 border-amber-500/40 text-amber-500">
            <AlertTriangle className="h-3 w-3 mr-1" /> Manual override
          </Badge>
        )}
      </div>

      {deal.verified_via === 'manual_override' && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="py-3 text-sm text-amber-500">
            <span className="font-semibold">Manually verified by super_admin override</span> — no Agreement was used.
            {deal.manual_override_reason ? <> Reason: {deal.manual_override_reason}</> : null}
          </CardContent>
        </Card>
      )}

      {/* §10 commission-integrity hold — surfaced prominently so a held deal is
          never mistaken for an ordinary pending one. */}
      {held && (
        <Card className="border-red-500/40 bg-red-500/5">
          <CardContent className="py-3.5 text-sm space-y-2">
            <div className="flex items-center gap-2 font-semibold text-red-400">
              <ShieldAlert className="h-4 w-4 shrink-0" /> Commission hold — variance approval required
            </div>
            <p className="text-red-400/90">{deal.integrity_hold}.</p>
            <p className="text-muted-foreground">
              Commission cannot be verified until a City Admin approves this exception.
              {deal.accepted_offer_amount && (
                <> Closing <span className="font-medium text-foreground">{formatETB(deal.closing_price)}</span> vs accepted offer <span className="font-medium text-foreground">{formatETB(deal.accepted_offer_amount)}</span>.</>
              )}
              {deal.tenant_confirmation_status === 'mismatch' && <> The tenant reported the confirmed amount does not match.</>}
              {deal.tenant_confirmation_status === 'pending' && <> The tenant has not yet confirmed the closing amount.</>}
            </p>
          </CardContent>
        </Card>
      )}

      {varianceCleared && (
        <Card className="border-emerald-500/40 bg-emerald-500/5">
          <CardContent className="py-3 text-sm text-emerald-500">
            <span className="font-semibold inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4" /> Variance exception approved</span>
            {deal.variance_approved_by ? <> by {deal.variance_approved_by}</> : null}
            {deal.variance_approved_at ? <> · {new Date(deal.variance_approved_at).toLocaleString()}</> : null}
            {deal.variance_approval_reason ? <span className="text-emerald-500/80"> — {deal.variance_approval_reason}</span> : null}
          </CardContent>
        </Card>
      )}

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

          {isSuperAdmin && pendingReview && (
            <Card className="border-amber-500/40 bg-amber-500/5 shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium text-amber-500 flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4" /> Manual override
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-amber-500/90">
                  Only for deals whose Agreement is legitimately unreachable through the
                  standard flow (legacy rows predating the Agreement Code system,
                  disputed or lost paperwork) — this does NOT check the signed-paper
                  evidence chain. Logged separately from a normal verification and
                  flagged distinctly everywhere this deal appears.
                </p>
                <Button
                  onClick={() => { setOverrideReason(''); setMsg(null); setOverrideOpen(true); }}
                  variant="outline"
                  className="w-full border-amber-500/40 text-amber-500 hover:bg-amber-500/10"
                >
                  Manually verify (override)
                </Button>
              </CardContent>
            </Card>
          )}

          {canApproveVariance && held && (
            <Card className="border-red-500/40 bg-red-500/5 shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium text-red-400 flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4" /> Variance approval
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-red-400/90">
                  These are the no-witness premium-broker closes. Approving clears the
                  commission hold so City Finance can verify — it does not itself verify.
                  A justification is required and permanently recorded on the deal.
                </p>
                <Button
                  onClick={() => { setVarianceReason(''); setMsg(null); setVarianceOpen(true); }}
                  variant="outline"
                  className="w-full border-red-500/40 text-red-400 hover:bg-red-500/10"
                >
                  Approve variance exception
                </Button>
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
          router.push('/admin/finance/verifications');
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

      <Dialog open={overrideOpen} onOpenChange={setOverrideOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-amber-500">Manually verify (override)</DialogTitle>
            <DialogDescription>
              This bypasses the Agreement-evidence gate entirely for this one deal. A
              justification is required and is permanently recorded on the transaction
              and in the audit log under a distinct action — it is never mistaken for a
              standard Agreement-verified close.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-2">
            <Textarea
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              rows={3}
              placeholder="Why is the Agreement unreachable? (legacy transaction, lost/disputed paperwork…)"
              className="bg-card border-border"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOverrideOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button
              onClick={() => {
                if (!overrideReason.trim()) { setMsg({ text: 'A justification is required.', type: 'error' }); return; }
                setOverrideOpen(false);
                setOverrideReauthOpen(true);
              }}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PasswordReentryDialog
        open={overrideReauthOpen}
        onOpenChange={setOverrideReauthOpen}
        title="Confirm manual override"
        description="Re-enter your password to manually verify this deal without the Agreement-evidence gate. This is irreversible and permanently logged."
        confirmLabel="Manually verify"
        onConfirmed={async () => {
          const res = await verifyDealManualOverride(deal.id, overrideReason.trim());
          if (res.error) throw new Error(res.error.message);
          router.push('/admin/finance/verifications');
        }}
      />

      <Dialog open={varianceOpen} onOpenChange={setVarianceOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-red-400">Approve variance exception</DialogTitle>
            <DialogDescription>
              {deal.integrity_hold ? `${deal.integrity_hold}. ` : ''}
              Approving clears the commission hold so City Finance can verify this deal.
              The justification is permanently recorded on the transaction and in the
              audit log. This does not itself verify or pay commission.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-2">
            <Textarea
              value={varianceReason}
              onChange={(e) => setVarianceReason(e.target.value)}
              rows={3}
              placeholder="Why is this below-band / unconfirmed close legitimate? (post-showing price reduction, tenant reached and agreed verbally…)"
              className="bg-card border-border"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setVarianceOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button
              onClick={() => {
                if (!varianceReason.trim()) { setMsg({ text: 'A justification is required.', type: 'error' }); return; }
                setVarianceOpen(false);
                setVarianceReauthOpen(true);
              }}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PasswordReentryDialog
        open={varianceReauthOpen}
        onOpenChange={setVarianceReauthOpen}
        title="Confirm variance approval"
        description="Re-enter your password to approve this commission-integrity exception. The clearance is permanently recorded on the deal."
        confirmLabel="Approve exception"
        onConfirmed={async () => {
          const res = await approveVarianceException(deal.id, varianceReason.trim());
          if (res.error) throw new Error(res.error.message);
          router.refresh();
        }}
      />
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
