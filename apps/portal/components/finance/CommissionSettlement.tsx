'use client';

import React, { useState, useTransition } from 'react';
import { getCommissionQueue, submitCommissionPayment, confirmCommissionPaid, type CommissionRow } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { HandCoins, Loader2 } from 'lucide-react';

const CHANNELS = ['bank_transfer', 'telebirr', 'chapa', 'cash'];
const humanize = (s: string) => s.replace(/_/g, ' ');

const statusBadge = (s: string) => {
  const map: Record<string, string> = { pending: 'text-amber-500', payment_submitted: 'text-blue-400', settled: 'text-emerald-500' };
  return <Badge variant="secondary" className={`capitalize ${map[s] ?? ''}`}>{s === 'settled' ? 'Paid' : humanize(s)}</Badge>;
};

export function CommissionSettlement({
  initialRows,
  initialNextCursor,
  canSettle,
}: {
  initialRows: CommissionRow[];
  initialNextCursor: string | null;
  canSettle: boolean;
}) {
  const [rows, setRows] = useState(initialRows);
  const [cursor, setCursor] = useState(initialNextCursor);
  const [pending, startTransition] = useTransition();

  // Submit-payment dialog
  const [payFor, setPayFor] = useState<CommissionRow | null>(null);
  const [channel, setChannel] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [remarks, setRemarks] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Reauth step
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthAction, setReauthAction] = useState<(() => Promise<void>) | null>(null);

  const refresh = () =>
    startTransition(async () => {
      const res = await getCommissionQueue();
      if (!res.error) { setRows(res.data ?? []); setCursor(res.nextCursor); }
    });

  const loadMore = () => {
    if (!cursor) return;
    startTransition(async () => {
      const res = await getCommissionQueue({ cursor });
      if (!res.error) { setRows((p) => [...p, ...(res.data ?? [])]); setCursor(res.nextCursor); }
    });
  };

  const openSubmit = (row: CommissionRow) => {
    setPayFor(row); setChannel('bank_transfer'); setReference(''); setPayDate(new Date().toISOString().slice(0, 10)); setRemarks(''); setFormError(null);
  };

  const continueToReauth = () => {
    if (!reference.trim()) { setFormError('A payment reference is required.'); return; }
    const row = payFor!;
    const details = {
      payment_channel: channel as 'bank_transfer' | 'telebirr' | 'chapa' | 'cash',
      payment_reference: reference.trim(),
      payment_date: payDate,
      remarks: remarks.trim() || undefined,
    };
    setPayFor(null);
    setReauthAction(() => async () => {
      const res = await submitCommissionPayment(row.id, details);
      if (res.error) throw new Error(res.error.message);
      refresh();
    });
    setReauthOpen(true);
  };

  const confirmPaid = (row: CommissionRow) => {
    setReauthAction(() => async () => {
      const res = await confirmCommissionPaid(row.id);
      if (res.error) throw new Error(res.error.message);
      refresh();
    });
    setReauthOpen(true);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <HandCoins className="h-6 w-6 text-indigo-500" /> Commission Settlement
        </h1>
        <p className="text-sm text-muted-foreground mt-1">Unpaid commissions from verified deals (Stage 11).</p>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Recipient</TableHead>
                <TableHead className="text-muted-foreground">Type</TableHead>
                <TableHead className="text-muted-foreground">Amount</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">Reference</TableHead>
                {canSettle && <TableHead className="text-muted-foreground text-right pr-6">Action</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="border-border"><TableCell colSpan={canSettle ? 6 : 5} className="text-center py-12 text-muted-foreground">No unpaid commissions.</TableCell></TableRow>
              ) : (
                rows.map((r) => (
                  <TableRow key={r.id} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6 font-medium text-foreground">{r.recipient}</TableCell>
                    <TableCell className="text-sm capitalize text-muted-foreground">{humanize(r.recipient_type)}</TableCell>
                    <TableCell className="text-sm">{formatETB(r.amount)}</TableCell>
                    <TableCell>{statusBadge(r.status)}</TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground">{r.payment_reference ?? '—'}</TableCell>
                    {canSettle && (
                      <TableCell className="text-right pr-6">
                        {r.status === 'pending' ? (
                          <Button size="sm" variant="outline" onClick={() => openSubmit(r)}>Submit payment</Button>
                        ) : r.status === 'payment_submitted' ? (
                          <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => confirmPaid(r)}>Confirm paid</Button>
                        ) : null}
                      </TableCell>
                    )}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {cursor && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore} disabled={pending}>{pending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Load more</Button>
        </div>
      )}

      {/* Submit payment details */}
      <Dialog open={!!payFor} onOpenChange={(o) => !o && setPayFor(null)}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader><DialogTitle>Submit payment — {payFor?.recipient}</DialogTitle></DialogHeader>
          <div className="py-2 space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Amount</label>
              <Input value={payFor ? formatETB(payFor.amount) : ''} readOnly className="bg-muted/40 border-border" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Payment method</label>
              <Select value={channel} onValueChange={(v) => setChannel(v ?? 'bank_transfer')}>
                <SelectTrigger className="bg-card border-border"><SelectValue /></SelectTrigger>
                <SelectContent>{CHANNELS.map((c) => <SelectItem key={c} value={c} className="capitalize">{humanize(c)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Payment transaction reference</label>
              <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank/Telebirr/Chapa reference" className="bg-card border-border" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Payment date</label>
              <Input type="date" value={payDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setPayDate(e.target.value)} className="bg-card border-border" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Remarks <span className="text-xs">(optional)</span></label>
              <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Any note for this payment" className="bg-card border-border" />
            </div>
            {formError && <p className="text-sm text-red-400">{formError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPayFor(null)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={continueToReauth} className="bg-indigo-600 hover:bg-indigo-700 text-white">Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PasswordReentryDialog
        open={reauthOpen}
        onOpenChange={setReauthOpen}
        title="Confirm financial action"
        description="Re-enter your password to record this commission payment."
        confirmLabel="Confirm"
        onConfirmed={async () => { if (reauthAction) await reauthAction(); }}
      />
    </div>
  );
}
