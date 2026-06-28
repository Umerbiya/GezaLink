'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { confirmDealPayment } from '@kiraylink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { AlertTriangle, CheckCircle, Building, CreditCard, User, Banknote } from 'lucide-react';
import Link from 'next/link';

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatETB(value: string | number) {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(d: string | Date) {
  return new Intl.DateTimeFormat('en-ET', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(d));
}

const SOURCE_LABEL: Record<string, string> = {
  owner_self_listed: 'Owner Self-Listed',
  subcity_admin_sourced: 'SubCity Admin Sourced',
  standard_broker_sourced: 'Standard Broker',
  premium_broker_sourced: 'Premium Broker',
};

const PAYOUT_TYPE_LABEL: Record<string, string> = {
  broker: 'Broker',
  subcity_admin: 'SubCity Admin',
  city_admin: 'City Admin',
  company: 'Company',
};

// ── Types ──────────────────────────────────────────────────────────────────────

interface PendingDeal {
  id: string;
  closing_price: string;
  closed_at: string | Date;
  listing_source: string;
  listing: {
    id: string;
    title: string;
    sub_city?: { name: string } | null;
    owner?: { full_name: string } | null;
    local_broker?: { profile?: { full_name: string } | null } | null;
  };
  executed_by: { full_name: string };
  payout_requests: Array<{
    id: string;
    payout_type: string;
    status: string;
    amount: string;
    payee: { full_name: string; role: string };
  }>;
}

// ── Approve Deal Dialog ────────────────────────────────────────────────────────

function ApproveDealDialog({
  deal,
  onClose,
}: {
  deal: PendingDeal;
  onClose: () => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [bankRef, setBankRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const pendingPayouts = deal.payout_requests.filter((p) => p.status === 'pending');

  const handleApprove = () => {
    if (!bankRef.trim()) return;
    setError(null);
    startTransition(async () => {
      const res = await confirmDealPayment({
        transactionId: deal.id,
        bankReferenceId: bankRef.trim(),
      });
      if (res?.error) {
        setError(res.error.message ?? 'Approval failed');
      } else {
        setDone(true);
        router.refresh();
        setTimeout(onClose, 1200);
      }
    });
  };

  return (
    <DialogContent className="bg-zinc-900 border-zinc-800 text-zinc-100 max-w-lg">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CreditCard className="h-5 w-5 text-indigo-400" />
          Approve Deal & Queue Payouts
        </DialogTitle>
        <DialogDescription className="text-zinc-400">
          Confirming bank receipt will approve all pending payout requests for this transaction. <strong className="text-zinc-200">This action is irreversible.</strong>
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 py-2">
        {/* Deal summary */}
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-2">Deal Summary</p>
          <div className="flex justify-between text-sm">
            <span className="text-zinc-400">Listing</span>
            <span className="text-zinc-200 truncate max-w-[220px] text-right">{deal.listing.title}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-zinc-400">Closing Price</span>
            <span className="font-mono font-bold text-emerald-400">ETB {formatETB(deal.closing_price)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-zinc-400">Source</span>
            <span className="text-zinc-300">{SOURCE_LABEL[deal.listing_source] ?? deal.listing_source}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-zinc-400">Closed</span>
            <span className="text-zinc-300">{formatDate(deal.closed_at)}</span>
          </div>
          {deal.listing.local_broker?.profile?.full_name && (
            <div className="flex justify-between text-sm">
              <span className="text-zinc-400">Broker</span>
              <span className="text-zinc-300">{deal.listing.local_broker.profile.full_name}</span>
            </div>
          )}
        </div>

        {/* Commission breakdown — shown before confirming per spec §7 */}
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-2">Commission to be Approved</p>
          <div className="space-y-1.5">
            {pendingPayouts.map((p) => (
              <div key={p.id} className="flex items-center justify-between py-1 border-b border-zinc-800/60 last:border-0">
                <div className="flex items-center gap-2">
                  <User className="h-3.5 w-3.5 text-zinc-500" />
                  <span className="text-sm text-zinc-300">{PAYOUT_TYPE_LABEL[p.payout_type] ?? p.payout_type}</span>
                  <span className="text-xs text-zinc-500">({p.payee.full_name})</span>
                </div>
                <span className="text-sm font-mono font-medium text-zinc-100">ETB {formatETB(p.amount)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Bank reference input */}
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-zinc-300 flex items-center gap-1.5">
            <Banknote className="h-4 w-4" /> Bank Reference ID
          </label>
          <Input
            value={bankRef}
            onChange={(e) => setBankRef(e.target.value)}
            placeholder="e.g. FT1234567890"
            className="bg-zinc-950 border-zinc-800 text-zinc-100 font-mono"
            autoFocus
          />
          <p className="text-xs text-zinc-500">
            Enter the reference number from your bank receipt confirming you received the full commission wire.
          </p>
        </div>

        {error && (
          <div className="rounded border border-red-500/20 bg-red-500/10 p-3 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-red-400 mt-0.5 shrink-0" />
            <p className="text-sm text-red-300">{error}</p>
          </div>
        )}

        {done && (
          <div className="rounded border border-emerald-500/20 bg-emerald-500/10 p-3 flex items-center gap-2">
            <CheckCircle className="h-4 w-4 text-emerald-400" />
            <p className="text-sm text-emerald-300">Deal approved. Payouts are now queued.</p>
          </div>
        )}
      </div>

      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={isPending} className="text-zinc-400 hover:text-white">
          Cancel
        </Button>
        <Button
          onClick={handleApprove}
          disabled={isPending || !bankRef.trim() || done}
          className="bg-indigo-600 hover:bg-indigo-700 text-white"
        >
          {isPending ? 'Processing…' : 'Confirm Receipt & Approve'}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export function PendingDealsPanel({ deals }: { deals: PendingDeal[] }) {
  const [selectedDeal, setSelectedDeal] = useState<PendingDeal | null>(null);

  if (deals.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center border border-zinc-800 rounded-xl bg-zinc-900/40">
        <CheckCircle className="h-12 w-12 text-emerald-500/40 mb-4" />
        <p className="text-lg font-medium text-zinc-300">No pending deals</p>
        <p className="text-sm text-zinc-500 mt-1">All transactions have been processed.</p>
      </div>
    );
  }

  return (
    <>
      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardHeader className="border-b border-zinc-800">
          <CardTitle className="text-zinc-100 flex items-center gap-2">
            <Building className="h-5 w-5 text-indigo-400" />
            Active Deals Awaiting Approval
          </CardTitle>
          <CardDescription className="text-zinc-400">
            Tenant/Owner has wired the commission to your bank account. Confirm receipt and approve each deal to queue payouts.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 pl-6">Property</TableHead>
                <TableHead className="text-zinc-400">Closing Price</TableHead>
                <TableHead className="text-zinc-400">Source</TableHead>
                <TableHead className="text-zinc-400">SubCity</TableHead>
                <TableHead className="text-zinc-400">Submitted By</TableHead>
                <TableHead className="text-zinc-400">Date</TableHead>
                <TableHead className="text-zinc-400 text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deals.map((deal) => {
                const hasPendingPayouts = deal.payout_requests.some((p) => p.status === 'pending');

                return (
                  <TableRow key={deal.id} className="border-zinc-800 hover:bg-zinc-800/40">
                    <TableCell className="pl-6">
                      <div className="text-sm font-medium text-zinc-200 max-w-[200px] truncate" title={deal.listing.title}>
                        {deal.listing.title}
                      </div>
                      {deal.listing.local_broker?.profile?.full_name && (
                        <div className="text-xs text-zinc-500 mt-0.5 flex items-center gap-1">
                          <User className="h-3 w-3" />
                          Broker: {deal.listing.local_broker.profile.full_name}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-sm text-emerald-400 font-medium">
                        ETB {formatETB(deal.closing_price)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs border-zinc-700 text-zinc-300">
                        {SOURCE_LABEL[deal.listing_source] ?? deal.listing_source}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-zinc-300 text-sm">
                      {deal.listing.sub_city?.name ?? '—'}
                    </TableCell>
                    <TableCell className="text-zinc-300 text-sm">
                      {deal.executed_by.full_name}
                    </TableCell>
                    <TableCell className="text-zinc-400 text-sm whitespace-nowrap">
                      {formatDate(deal.closed_at)}
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <div className="flex items-center justify-end gap-2">
                        <Link
                          href={`/dashboard/transactions/${deal.id}`}
                          className="text-xs text-indigo-400 hover:underline"
                        >
                          View
                        </Link>
                        {hasPendingPayouts ? (
                          <Button
                            size="sm"
                            onClick={() => setSelectedDeal(deal)}
                            className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs h-7 px-3"
                          >
                            Approve Deal
                          </Button>
                        ) : (
                          <Badge variant="outline" className="text-xs border-emerald-700/50 text-emerald-400">
                            Approved
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {selectedDeal && (
        <Dialog open={!!selectedDeal} onOpenChange={(open) => { if (!open) setSelectedDeal(null); }}>
          <ApproveDealDialog deal={selectedDeal} onClose={() => setSelectedDeal(null)} />
        </Dialog>
      )}
    </>
  );
}
