'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { approveBoostRequest, rejectBoostRequest, errorMessage, type BoostRequestRow } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Zap, CheckCircle2, XCircle, Loader2, Landmark } from 'lucide-react';
import { formatETB } from '@/lib/utils';
import { formatDate } from '@/components/users/user-meta';

const STATUS_TABS = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'failed', label: 'Rejected' },
];

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  confirmed: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  failed: 'bg-red-500/15 text-red-500 dark:text-red-400',
  refunded: 'bg-muted text-muted-foreground',
};

export function BoostRequestsQueue({
  rows,
  canReview,
  activeStatus,
}: {
  rows: BoostRequestRow[];
  canReview: boolean;
  activeStatus: string;
}) {
  const [items, setItems] = useState(rows);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<BoostRequestRow | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const doApprove = (id: string) => {
    setError(null);
    setBusyId(id);
    startTransition(async () => {
      const res = await approveBoostRequest(id);
      setBusyId(null);
      if (res.error) { setError(errorMessage(res.error)); return; }
      setItems((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'confirmed' } : r)));
    });
  };

  const doReject = () => {
    if (!rejectTarget) return;
    setError(null);
    startTransition(async () => {
      const res = await rejectBoostRequest(rejectTarget.id, reason.trim() || undefined);
      if (res.error) { setError(errorMessage(res.error)); return; }
      setItems((prev) => prev.map((r) => (r.id === rejectTarget.id ? { ...r, status: 'failed' } : r)));
      setRejectTarget(null);
      setReason('');
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <Zap className="h-6 w-6 text-amber-500" /> Boost Requests
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Owner-submitted bank-transfer boost payments awaiting review, plus their approval history.
          </p>
        </div>
        <div className="flex gap-1 rounded-lg border border-border bg-card p-1">
          {STATUS_TABS.map((tab) => (
            <Link
              key={tab.value}
              href={tab.value ? `/dashboard/listings/boost-requests?status=${tab.value}` : '/dashboard/listings/boost-requests'}
              className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                activeStatus === tab.value ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </Link>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-md text-sm bg-red-500/10 text-red-400 border border-red-500/20">{error}</div>
      )}

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Listing</TableHead>
                <TableHead className="text-muted-foreground">Requested by</TableHead>
                <TableHead className="text-muted-foreground">Package</TableHead>
                <TableHead className="text-muted-foreground">Amount</TableHead>
                <TableHead className="text-muted-foreground">Payment proof</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">Requested</TableHead>
                {canReview && <TableHead className="text-muted-foreground text-right pr-6">Review</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={canReview ? 8 : 7} className="text-center py-12 text-muted-foreground">
                    No boost requests {activeStatus ? `with status "${activeStatus}"` : 'yet'}.
                  </TableCell>
                </TableRow>
              ) : (
                items.map((r) => (
                  <TableRow key={r.id} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6">
                      <Link href={`/dashboard/listings/${r.listing_id}`} className="font-medium text-foreground hover:underline">
                        {r.listing_title}
                      </Link>
                      <div className="text-xs text-muted-foreground">{r.sub_city}, {r.city}</div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{r.requested_by}</TableCell>
                    <TableCell className="text-sm">
                      {r.package_label ?? `${r.duration_days} days`}
                    </TableCell>
                    <TableCell className="text-sm">{r.amount ? formatETB(r.amount) : '—'}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {r.bank_name ? (
                        <span className="flex items-center gap-1">
                          <Landmark className="h-3.5 w-3.5 shrink-0" />
                          <span className="capitalize">{r.bank_name}</span>
                          {r.bank_reference && <span className="font-mono text-xs">· {r.bank_reference}</span>}
                        </span>
                      ) : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className={`capitalize ${STATUS_STYLE[r.status] ?? ''}`}>
                        {r.status === 'failed' ? 'rejected' : r.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{formatDate(r.created_at)}</TableCell>
                    {canReview && (
                      <TableCell className="text-right pr-6">
                        {r.status === 'pending' ? (
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              className="bg-emerald-600 hover:bg-emerald-700 text-white h-8"
                              disabled={pending && busyId === r.id}
                              onClick={() => doApprove(r.id)}
                            >
                              {pending && busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="border-red-500/40 text-red-400 hover:bg-red-500/10 h-8"
                              disabled={pending}
                              onClick={() => { setError(null); setReason(''); setRejectTarget(r); }}
                            >
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {r.approved_by ? `by ${r.approved_by}` : '—'}
                          </span>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!rejectTarget} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-red-400">Reject boost request</DialogTitle>
            <DialogDescription>
              The owner is notified. This does not activate the boost — {rejectTarget?.listing_title} stays as-is.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-2">
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="Reason (optional) — e.g. reference not found, amount mismatch…"
              className="bg-card border-border"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectTarget(null)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={doReject} disabled={pending} className="bg-red-600 hover:bg-red-700 text-white">
              {pending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
