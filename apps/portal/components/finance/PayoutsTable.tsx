'use client';

import React, { useState, useTransition, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { approvePayout, rejectPayout, settlePayout, errorMessage, type PayoutRow, type PayoutStats } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DataTable } from '@/components/ui/data-table';
import { RaiseDisputeDialog } from '@/components/disputes/RaiseDisputeDialog';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  MoreHorizontal, CheckCircle2, XCircle, Building2, AlertTriangle, Search, X, SearchX,
  ListChecks, Clock, Landmark, CreditCard, Loader2, ShieldAlert,
} from 'lucide-react';

const STATUS_TONE: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  approved: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400',
  rejected: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
  settled: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
};

interface PayoutsTableProps {
  initialPayouts: PayoutRow[];
  total: number;
  stats: PayoutStats;
  myId: string;
}

export function PayoutsTable({ initialPayouts, total, stats, myId }: PayoutsTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();
  const [isActionPending, startAction] = useTransition();

  const page = Number(searchParams.get('page') ?? '1') || 1;
  const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
  const status = searchParams.get('status') ?? '';
  const payoutType = searchParams.get('payoutType') ?? '';
  const searchQuery = searchParams.get('search') ?? '';

  const [disputePayoutId, setDisputePayoutId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(searchQuery);
  useEffect(() => setSearchInput(searchQuery), [searchQuery]);

  const updateParams = (patch: Record<string, string | null>, opts?: { resetPage?: boolean }) => {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(patch).forEach(([k, v]) => {
      if (v === null || v === '') params.delete(k);
      else params.set(k, v);
    });
    if (opts?.resetPage !== false) params.set('page', '1');
    startNav(() => router.push(`${pathname}?${params.toString()}`, { scroll: false }));
  };

  useEffect(() => {
    if (searchInput === searchQuery) return;
    const t = setTimeout(() => updateParams({ search: searchInput || null }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const hasActiveFilters = Boolean(searchQuery || status || payoutType);
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: null, status: null, payoutType: null });
  };

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const selectablePayouts = initialPayouts.filter((p) => p.status === 'pending' && p.payee.id !== myId);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleAll = () => {
    setSelectedIds((prev) =>
      prev.size === selectablePayouts.length ? new Set() : new Set(selectablePayouts.map((p) => p.id)),
    );
  };

  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleBulkApprove = () => {
    if (selectedIds.size === 0) return;
    setError(null);
    startAction(async () => {
      const res = await approvePayout(Array.from(selectedIds));
      if (res.error) setError(errorMessage(res.error));
      else { setSelectedIds(new Set()); router.refresh(); }
    });
  };

  const handleApprove = (payout: PayoutRow) => {
    setError(null);
    setBusyId(payout.id);
    startAction(async () => {
      const res = await approvePayout(payout.id);
      setBusyId(null);
      if (res.error) setError(errorMessage(res.error));
      else router.refresh();
    });
  };

  // Settle dialog
  const [settleTarget, setSettleTarget] = useState<PayoutRow | null>(null);
  const [bankRef, setBankRef] = useState('');
  const [settleError, setSettleError] = useState<string | null>(null);

  const submitSettlement = () => {
    if (!settleTarget || !bankRef.trim()) return;
    setSettleError(null);
    startAction(async () => {
      const res = await settlePayout(settleTarget.id, bankRef.trim());
      if (res.error) setSettleError(errorMessage(res.error));
      else { setSettleTarget(null); setBankRef(''); router.refresh(); }
    });
  };

  // Reject dialog
  const [rejectTarget, setRejectTarget] = useState<PayoutRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);

  const submitRejection = () => {
    if (!rejectTarget || !rejectReason.trim()) return;
    setRejectError(null);
    startAction(async () => {
      const res = await rejectPayout(rejectTarget.id, rejectReason.trim());
      if (res?.error) setRejectError(res.error.message);
      else { setRejectTarget(null); setRejectReason(''); router.refresh(); }
    });
  };

  const columns: ColumnDef<PayoutRow>[] = React.useMemo(
    () => [
      {
        id: 'select',
        header: () => (
          <input
            type="checkbox"
            checked={selectablePayouts.length > 0 && selectedIds.size === selectablePayouts.length}
            onChange={toggleAll}
            disabled={selectablePayouts.length === 0}
            className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
          />
        ),
        cell: ({ row }) => {
          const p = row.original;
          const canSelect = p.status === 'pending' && p.payee.id !== myId;
          return (
            <input
              type="checkbox"
              checked={selectedIds.has(p.id)}
              onChange={() => toggleSelect(p.id)}
              disabled={!canSelect}
              className="h-4 w-4 rounded border-border text-primary focus:ring-primary disabled:opacity-40"
            />
          );
        },
      },
      {
        id: 'payee',
        header: 'Payee',
        cell: ({ row }) => (
          <div>
            <p className="text-sm font-medium text-foreground">{row.original.payee.full_name}</p>
            <p className="text-xs text-muted-foreground capitalize mt-0.5">{row.original.payout_type.replace(/_/g, ' ')}</p>
          </div>
        ),
      },
      {
        accessorKey: 'amount',
        header: 'Amount',
        cell: ({ row }) => <span className="text-sm font-medium text-foreground tabular-nums">{formatETB(row.original.amount)}</span>,
      },
      {
        id: 'transaction',
        header: 'Transaction',
        cell: ({ row }) => (
          <Link href={`/admin/transactions/${row.original.transaction.id}`} className="text-sm text-primary hover:underline truncate max-w-[160px] block" title={row.original.transaction.listing.title}>
            {row.original.transaction.listing.title}
          </Link>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <Badge variant="outline" className={`${STATUS_TONE[row.original.status] ?? ''} text-xs capitalize`}>
            {row.original.status}
          </Badge>
        ),
      },
      {
        id: 'bank_ref',
        header: 'Bank Ref',
        cell: ({ row }) =>
          row.original.bank_reference_id ? (
            <span className="text-xs text-muted-foreground font-mono inline-flex items-center gap-1">
              <Building2 className="h-3 w-3" /> {row.original.bank_reference_id}
            </span>
          ) : (
            <span className="text-muted-foreground/70 text-xs">—</span>
          ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const p = row.original;
          const canApprove = p.status === 'pending' && p.payee.id !== myId;
          const canSettle = p.status === 'approved';
          const isOwn = p.status === 'pending' && p.payee.id === myId;
          const canDispute = p.status === 'pending' || p.status === 'approved' || p.status === 'payment_submitted';
          if (!canApprove && !canSettle && !isOwn && !canDispute) return null;
          return (
            <div className="flex justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" disabled={busyId === p.id} />}>
                  {busyId === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
                  <span className="sr-only">Open menu</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Actions</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {canApprove && (
                      <>
                        <DropdownMenuItem onClick={() => handleApprove(p)}>
                          <CheckCircle2 className="mr-2 h-4 w-4" /> Approve payout
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => { setRejectTarget(p); setRejectReason(''); setRejectError(null); }} variant="destructive">
                          <XCircle className="mr-2 h-4 w-4" /> Reject
                        </DropdownMenuItem>
                      </>
                    )}
                    {canSettle && (
                      <DropdownMenuItem onClick={() => { setSettleTarget(p); setBankRef(''); setSettleError(null); }}>
                        <Landmark className="mr-2 h-4 w-4" /> Mark as settled
                      </DropdownMenuItem>
                    )}
                    {isOwn && (
                      <DropdownMenuItem disabled className="text-muted-foreground">
                        Cannot approve own payout
                      </DropdownMenuItem>
                    )}
                    {canDispute && (
                      <DropdownMenuItem onClick={() => setDisputePayoutId(p.id)}>
                        <ShieldAlert className="mr-2 h-4 w-4" /> Raise dispute (hold)
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedIds, selectablePayouts, busyId, myId],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Payout Management</h1>
          <p className="text-sm text-muted-foreground mt-1">Review, approve, and settle commission disbursements.</p>
        </div>
        {selectedIds.size > 0 && (
          <Button onClick={handleBulkApprove} disabled={isActionPending} className="shrink-0">
            {isActionPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Approve selected ({selectedIds.size})
          </Button>
        )}
      </div>

      {/* Stat tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatTile label="All payouts" value={stats.total} icon={ListChecks} tone="neutral" active={!status} onClick={() => updateParams({ status: null })} />
        <StatTile label="Pending" value={stats.pending} icon={Clock} tone="amber" active={status === 'pending'} onClick={() => updateParams({ status: 'pending' })} />
        <StatTile label="Approved (unpaid)" value={stats.approved} icon={CreditCard} tone="amber" active={status === 'approved'} onClick={() => updateParams({ status: 'approved' })} />
        <StatTile label="Settled" value={stats.settled} icon={CheckCircle2} tone="emerald" active={status === 'settled'} onClick={() => updateParams({ status: 'settled' })} />
        <StatTile label="Rejected" value={stats.rejected} icon={XCircle} tone="red" active={status === 'rejected'} onClick={() => updateParams({ status: 'rejected' })} />
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by payee or listing…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={payoutType || 'any'} onValueChange={(v) => v && updateParams({ payoutType: v === 'any' ? null : v })}>
            <SelectTrigger className="h-9 w-[150px]"><SelectValue placeholder="Payout type" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any type</SelectItem>
              <SelectItem value="broker">Broker</SelectItem>
              <SelectItem value="subcity_admin">SubCity Admin</SelectItem>
              <SelectItem value="city_admin">City Admin</SelectItem>
              <SelectItem value="company">Company</SelectItem>
            </SelectContent>
          </Select>
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="text-muted-foreground">
              <X className="h-3.5 w-3.5" /> Clear
            </Button>
          )}
        </div>
      </div>

      {/* Table */}
      <DataTable
        columns={columns}
        data={initialPayouts}
        isLoading={isNavPending}
        pagination={{
          page,
          pageSize,
          total,
          onPageChange: (p) => updateParams({ page: `${p}` }, { resetPage: false }),
          onPageSizeChange: (size) => updateParams({ pageSize: `${size}` }),
        }}
        emptyState={
          hasActiveFilters ? (
            <div className="flex flex-col items-center gap-2 py-6">
              <SearchX className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No matching payouts</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">Clear filters</Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <Landmark className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No payouts found</p>
              <p className="text-xs text-muted-foreground">Payouts are created automatically when a deal is verified.</p>
            </div>
          )
        }
      />

      {/* Settle dialog */}
      {disputePayoutId && (
        <RaiseDisputeDialog
          subjectType="payout"
          subjectId={disputePayoutId}
          open
          onOpenChange={(v) => { if (!v) setDisputePayoutId(null); }}
        />
      )}

      <Dialog open={!!settleTarget} onOpenChange={(v) => { if (!v && !isActionPending) { setSettleTarget(null); setSettleError(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Landmark className="h-5 w-5 text-emerald-500" /> Settle payout
            </DialogTitle>
            <DialogDescription>
              Record the manual bank transfer for <strong className="text-foreground">{settleTarget?.payee.full_name}</strong>. A
              payout_debit ledger entry will be created. <strong className="text-foreground">This is irreversible.</strong>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
              <p className="text-sm text-amber-600 dark:text-amber-400">
                Only mark as settled after you have physically transferred the funds to the payee&apos;s bank account.
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Bank reference ID / tx hash</label>
              <Input value={bankRef} onChange={(e) => setBankRef(e.target.value)} placeholder="e.g. FT1234567890" className="font-mono" autoFocus />
            </div>
            {settleError && <p className="text-sm text-destructive">{settleError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSettleTarget(null)} disabled={isActionPending}>Cancel</Button>
            <Button onClick={submitSettlement} disabled={isActionPending || !bankRef.trim()} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              {isActionPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Confirm settlement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject dialog */}
      <Dialog open={!!rejectTarget} onOpenChange={(v) => { if (!v && !isActionPending) { setRejectTarget(null); setRejectError(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <XCircle className="h-5 w-5" /> Reject payout
            </DialogTitle>
            <DialogDescription>
              A rejection reason is required and will be logged in the audit log. {rejectTarget?.payee.full_name} will be notified.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <label className="text-sm font-medium text-muted-foreground">Rejection reason</label>
            <Input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Broker has active compliance flag" autoFocus />
          </div>
          {rejectError && <p className="text-sm text-destructive">{rejectError}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectTarget(null)} disabled={isActionPending}>Cancel</Button>
            <Button variant="destructive" onClick={submitRejection} disabled={isActionPending || !rejectReason.trim()}>
              {isActionPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Reject payout
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
