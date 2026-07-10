'use client';

import React, { useState, useTransition } from 'react';
import { getAdjustments, requestAdjustment, requestReversal, approveAdjustment, rejectAdjustment, type AdjustmentRow } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { Scale, Loader2 } from 'lucide-react';

const statusBadge = (s: string) => {
  const cls: Record<string, string> = { pending: 'text-amber-500', approved: 'text-emerald-500', rejected: 'text-red-400' };
  return <Badge variant="secondary" className={`capitalize ${cls[s] ?? ''}`}>{s}</Badge>;
};

export function AdjustmentsView({
  initialRows,
  initialNextCursor,
  canRequest,
  canApprove,
}: {
  initialRows: AdjustmentRow[];
  initialNextCursor: string | null;
  canRequest: boolean;
  canApprove: boolean;
}) {
  const [rows, setRows] = useState(initialRows);
  const [cursor, setCursor] = useState(initialNextCursor);
  const [pending, startTransition] = useTransition();

  const [reqOpen, setReqOpen] = useState(false);
  const [kind, setKind] = useState<'adjustment' | 'reversal'>('adjustment');
  const [txId, setTxId] = useState('');
  const [amount, setAmount] = useState('');
  const [recipientId, setRecipientId] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthAction, setReauthAction] = useState<(() => Promise<void>) | null>(null);

  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const refresh = () => startTransition(async () => { const r = await getAdjustments(); if (!r.error) { setRows(r.data ?? []); setCursor(r.nextCursor); } });
  const loadMore = () => cursor && startTransition(async () => { const r = await getAdjustments({ cursor }); if (!r.error) { setRows((p) => [...p, ...(r.data ?? [])]); setCursor(r.nextCursor); } });

  const submitRequest = () => {
    if (!txId.trim()) { setFormError('Transaction ID is required.'); return; }
    if (!reason.trim()) { setFormError('A reason is required.'); return; }
    if (kind === 'adjustment' && !amount.trim()) { setFormError('Amount is required for an adjustment.'); return; }
    const payload = { kind, txId: txId.trim(), amount: amount.trim(), recipientId: recipientId.trim(), reason: reason.trim() };
    setReqOpen(false);
    setReauthAction(() => async () => {
      const res = payload.kind === 'adjustment'
        ? await requestAdjustment(payload.txId, { amount: payload.amount, recipient_id: payload.recipientId || undefined, reason: payload.reason })
        : await requestReversal(payload.txId, payload.reason);
      if (res.error) throw new Error(res.error.message);
      refresh();
    });
    setReauthOpen(true);
  };

  const approve = (id: string) => {
    setReauthAction(() => async () => { const res = await approveAdjustment(id); if (res.error) throw new Error(res.error.message); refresh(); });
    setReauthOpen(true);
  };

  const doReject = () => {
    if (!rejectReason.trim() || !rejectFor) return;
    const id = rejectFor;
    startTransition(async () => { const res = await rejectAdjustment(id, rejectReason.trim()); if (!res.error) { setRejectFor(null); setRejectReason(''); refresh(); } });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2"><Scale className="h-6 w-6 text-indigo-500" /> Adjustments &amp; Reversals</h1>
          <p className="text-sm text-muted-foreground mt-1">Dual-approved financial corrections (§5.5).</p>
        </div>
        {canRequest && (
          <Button onClick={() => { setKind('adjustment'); setTxId(''); setAmount(''); setRecipientId(''); setReason(''); setFormError(null); setReqOpen(true); }} className="bg-indigo-600 hover:bg-indigo-700 text-white">
            Request correction
          </Button>
        )}
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Deal</TableHead>
                <TableHead className="text-muted-foreground">Kind</TableHead>
                <TableHead className="text-muted-foreground">Amount</TableHead>
                <TableHead className="text-muted-foreground">Reason</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                {canApprove && <TableHead className="text-muted-foreground text-right pr-6">Action</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="border-border"><TableCell colSpan={canApprove ? 6 : 5} className="text-center py-12 text-muted-foreground">No corrections.</TableCell></TableRow>
              ) : rows.map((a) => (
                <TableRow key={a.id} className="border-border hover:bg-muted/40">
                  <TableCell className="pl-6 font-medium text-foreground">{a.listing}</TableCell>
                  <TableCell className="text-sm capitalize text-muted-foreground">{a.kind}</TableCell>
                  <TableCell className="text-sm">{a.amount ? formatETB(a.amount) : '—'}</TableCell>
                  <TableCell className="max-w-xs truncate text-sm text-muted-foreground">{a.reason}</TableCell>
                  <TableCell>{statusBadge(a.status)}</TableCell>
                  {canApprove && (
                    <TableCell className="text-right pr-6">
                      {a.status === 'pending' && (
                        <div className="flex justify-end gap-2">
                          <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => approve(a.id)}>Approve</Button>
                          <Button size="sm" variant="outline" className="border-red-500/40 text-red-400" onClick={() => { setRejectFor(a.id); setRejectReason(''); }}>Reject</Button>
                        </div>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {cursor && <div className="flex justify-center"><Button variant="outline" onClick={loadMore} disabled={pending}>{pending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Load more</Button></div>}

      {/* Request dialog */}
      <Dialog open={reqOpen} onOpenChange={setReqOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader><DialogTitle>Request correction</DialogTitle></DialogHeader>
          <div className="py-2 space-y-3">
            <div className="flex gap-2">
              <button type="button" onClick={() => setKind('adjustment')} className={`flex-1 rounded-lg border px-3 py-2 text-sm ${kind === 'adjustment' ? 'border-indigo-500 text-foreground' : 'border-border text-muted-foreground'}`}>Adjustment</button>
              <button type="button" onClick={() => setKind('reversal')} className={`flex-1 rounded-lg border px-3 py-2 text-sm ${kind === 'reversal' ? 'border-indigo-500 text-foreground' : 'border-border text-muted-foreground'}`}>Reversal</button>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Transaction ID</label>
              <Input value={txId} onChange={(e) => setTxId(e.target.value)} placeholder="Deal / transaction id" className="bg-card border-border font-mono text-xs" />
            </div>
            {kind === 'adjustment' && (
              <>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Amount (ETB, may be negative)</label>
                  <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="bg-card border-border" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Recipient profile ID</label>
                  <Input value={recipientId} onChange={(e) => setRecipientId(e.target.value)} placeholder="payee id" className="bg-card border-border font-mono text-xs" />
                </div>
              </>
            )}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Reason</label>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="bg-card border-border" />
            </div>
            {formError && <p className="text-sm text-red-400">{formError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReqOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={submitRequest} className="bg-indigo-600 hover:bg-indigo-700 text-white">Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject dialog */}
      <Dialog open={!!rejectFor} onOpenChange={(o) => !o && setRejectFor(null)}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader><DialogTitle className="text-red-400">Reject correction</DialogTitle></DialogHeader>
          <div className="py-2"><Textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} placeholder="Reason" className="bg-card border-border" /></div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectFor(null)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={doReject} disabled={pending} className="bg-red-600 hover:bg-red-700 text-white">Reject</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PasswordReentryDialog
        open={reauthOpen}
        onOpenChange={setReauthOpen}
        title="Confirm financial action"
        description="Re-enter your password to record this correction."
        confirmLabel="Confirm"
        onConfirmed={async () => { if (reauthAction) await reauthAction(); }}
      />
    </div>
  );
}
