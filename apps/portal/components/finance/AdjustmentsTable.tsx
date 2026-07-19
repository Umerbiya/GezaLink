'use client';

import React, { useState, useTransition, useEffect } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { requestAdjustment, requestReversal, approveAdjustment, rejectAdjustment, type AdjustmentRow, type AdjustmentStats } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  Scale, Search, ListChecks, Clock, CheckCircle2, XCircle, Plus, X, SearchX,
} from 'lucide-react';

interface AdjustmentsTableProps {
  initialRows: AdjustmentRow[];
  total: number;
  stats: AdjustmentStats;
  canRequest: boolean;
  canApprove: boolean;
}

const STATUS_TONE: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  approved: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  rejected: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
};

const timeAgo = (d: string | Date) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function AdjustmentsTable({ initialRows, total, stats, canRequest, canApprove }: AdjustmentsTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();

  const page = Number(searchParams.get('page') ?? '1') || 1;
  const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
  const status = searchParams.get('status') ?? '';
  const kind = searchParams.get('kind') ?? '';
  const searchQuery = searchParams.get('search') ?? '';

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

  const hasActiveFilters = Boolean(searchQuery || status || kind);
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: null, status: null, kind: null });
  };

  // Request correction form
  const [reqOpen, setReqOpen] = useState(false);
  const [reqKind, setReqKind] = useState<'adjustment' | 'reversal'>('adjustment');
  const [txId, setTxId] = useState('');
  const [amount, setAmount] = useState('');
  const [recipientId, setRecipientId] = useState('');
  const [reqReason, setReqReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthAction, setReauthAction] = useState<(() => Promise<void>) | null>(null);
  const [reauthTitle, setReauthTitle] = useState('Confirm financial action');
  const [reauthDescription, setReauthDescription] = useState('Re-enter your password to record this correction.');

  const [rejectFor, setRejectFor] = useState<AdjustmentRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejectPending, startRejectTransition] = useTransition();

  const openRequestDialog = () => {
    setReqKind('adjustment');
    setTxId('');
    setAmount('');
    setRecipientId('');
    setReqReason('');
    setFormError(null);
    setReqOpen(true);
  };

  const submitRequest = () => {
    if (!txId.trim()) { setFormError('Transaction ID is required.'); return; }
    if (!reqReason.trim()) { setFormError('A reason is required.'); return; }
    if (reqKind === 'adjustment' && !amount.trim()) { setFormError('Amount is required for an adjustment.'); return; }
    const payload = { kind: reqKind, txId: txId.trim(), amount: amount.trim(), recipientId: recipientId.trim(), reason: reqReason.trim() };
    setReqOpen(false);
    setReauthTitle('Confirm financial action');
    setReauthDescription('Re-enter your password to record this correction.');
    setReauthAction(() => async () => {
      const res = payload.kind === 'adjustment'
        ? await requestAdjustment(payload.txId, { amount: payload.amount, recipient_id: payload.recipientId || undefined, reason: payload.reason })
        : await requestReversal(payload.txId, payload.reason);
      if (res.error) throw new Error(res.error.message);
      router.refresh();
    });
    setReauthOpen(true);
  };

  const approve = (a: AdjustmentRow) => {
    setReauthTitle('Approve correction');
    setReauthDescription('Re-enter your password to approve this correction. This writes compensating ledger entries and is irreversible.');
    setReauthAction(() => async () => {
      const res = await approveAdjustment(a.id);
      if (res.error) throw new Error(res.error.message);
      router.refresh();
    });
    setReauthOpen(true);
  };

  const doReject = () => {
    if (!rejectReason.trim() || !rejectFor) { setRejectError('A reason is required.'); return; }
    setRejectError(null);
    startRejectTransition(async () => {
      const res = await rejectAdjustment(rejectFor.id, rejectReason.trim());
      if (res.error) { setRejectError(res.error.message); return; }
      setRejectFor(null);
      setRejectReason('');
      router.refresh();
    });
  };

  const columns: ColumnDef<AdjustmentRow>[] = React.useMemo(
    () => [
      {
        accessorKey: 'listing',
        header: 'Deal',
        cell: ({ row }) => (
          <p className="text-sm font-medium text-foreground max-w-[200px] truncate" title={row.original.listing}>
            {row.original.listing}
          </p>
        ),
      },
      {
        accessorKey: 'kind',
        header: 'Kind',
        cell: ({ row }) => <span className="text-sm capitalize text-muted-foreground">{row.original.kind}</span>,
      },
      {
        accessorKey: 'amount',
        header: 'Amount',
        cell: ({ row }) => (
          <span className="text-sm font-medium text-foreground tabular-nums">
            {row.original.amount ? formatETB(row.original.amount) : '—'}
          </span>
        ),
      },
      {
        accessorKey: 'reason',
        header: 'Reason',
        cell: ({ row }) => (
          <p className="text-sm text-muted-foreground max-w-[220px] truncate" title={row.original.reason}>{row.original.reason}</p>
        ),
      },
      {
        id: 'requested_by',
        header: 'Requested by',
        cell: ({ row }) => (
          <div>
            <p className="text-sm text-foreground">{row.original.requested_by_name}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{timeAgo(row.original.created_at)}</p>
          </div>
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
      ...(canApprove
        ? [{
            id: 'actions',
            header: () => <div className="text-right">Actions</div>,
            cell: ({ row }: { row: { original: AdjustmentRow } }) => {
              const a = row.original;
              if (a.status !== 'pending') return null;
              return (
                <div className="flex items-center justify-end gap-2">
                  <Button size="sm" onClick={() => approve(a)} className="bg-emerald-600 hover:bg-emerald-700 text-white h-7 px-2.5 text-xs">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => { setRejectFor(a); setRejectReason(''); setRejectError(null); }}
                    className="border-red-500/40 text-red-500 hover:bg-red-500/10 h-7 px-2.5 text-xs"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </Button>
                </div>
              );
            },
          } as ColumnDef<AdjustmentRow>]
        : []),
    ],
    [canApprove],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Scale className="h-6 w-6 text-indigo-500" /> Adjustments &amp; Reversals
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Dual-approved financial corrections to verified deals.</p>
        </div>
        {canRequest && (
          <Button className="shrink-0" onClick={openRequestDialog}>
            <Plus className="h-4 w-4" /> Request correction
          </Button>
        )}
      </div>

      {/* Stat tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="All corrections" value={stats.total} icon={ListChecks} tone="neutral" active={!status} onClick={() => updateParams({ status: null })} />
        <StatTile label="Pending" value={stats.pending} icon={Clock} tone="amber" active={status === 'pending'} onClick={() => updateParams({ status: 'pending' })} />
        <StatTile label="Approved" value={stats.approved} icon={CheckCircle2} tone="emerald" active={status === 'approved'} onClick={() => updateParams({ status: 'approved' })} />
        <StatTile label="Rejected" value={stats.rejected} icon={XCircle} tone="red" active={status === 'rejected'} onClick={() => updateParams({ status: 'rejected' })} />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by listing…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={kind || 'any'} onValueChange={(v) => v && updateParams({ kind: v === 'any' ? null : v })}>
            <SelectTrigger className="h-9 w-[140px]"><SelectValue placeholder="Kind" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any kind</SelectItem>
              <SelectItem value="adjustment">Adjustment</SelectItem>
              <SelectItem value="reversal">Reversal</SelectItem>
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
        data={initialRows}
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
              <p className="text-sm font-medium text-foreground">No matching corrections</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">Clear filters</Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <Scale className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No corrections</p>
              <p className="text-xs text-muted-foreground">Adjustments and reversals will show up here once requested.</p>
            </div>
          )
        }
      />

      {/* Request dialog */}
      <Dialog open={reqOpen} onOpenChange={setReqOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request correction</DialogTitle>
            <DialogDescription>A Super Admin must approve before compensating ledger entries are written.</DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-3">
            <div className="flex gap-2">
              <button type="button" onClick={() => setReqKind('adjustment')} className={`flex-1 rounded-lg border px-3 py-2 text-sm ${reqKind === 'adjustment' ? 'border-primary text-foreground' : 'border-border text-muted-foreground'}`}>Adjustment</button>
              <button type="button" onClick={() => setReqKind('reversal')} className={`flex-1 rounded-lg border px-3 py-2 text-sm ${reqKind === 'reversal' ? 'border-primary text-foreground' : 'border-border text-muted-foreground'}`}>Reversal</button>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Transaction ID</label>
              <Input value={txId} onChange={(e) => setTxId(e.target.value)} placeholder="Deal / transaction id" className="font-mono text-xs" />
            </div>
            {reqKind === 'adjustment' && (
              <>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Amount (ETB, may be negative)</label>
                  <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Recipient profile ID</label>
                  <Input value={recipientId} onChange={(e) => setRecipientId(e.target.value)} placeholder="payee id" className="font-mono text-xs" />
                </div>
              </>
            )}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Reason</label>
              <Textarea value={reqReason} onChange={(e) => setReqReason(e.target.value)} rows={3} />
            </div>
            {formError && <p className="text-sm text-destructive">{formError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReqOpen(false)}>Cancel</Button>
            <Button onClick={submitRequest}>Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject dialog */}
      <Dialog open={!!rejectFor} onOpenChange={(o) => { if (!o && !rejectPending) { setRejectFor(null); setRejectError(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">Reject correction</DialogTitle>
            <DialogDescription>
              {rejectFor?.listing} — the requester will see your note.
            </DialogDescription>
          </DialogHeader>
          <Textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} placeholder="Reason" autoFocus />
          {rejectError && <p className="text-sm text-destructive">{rejectError}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectFor(null)} disabled={rejectPending}>Cancel</Button>
            <Button variant="destructive" onClick={doReject} disabled={rejectPending}>Reject</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PasswordReentryDialog
        open={reauthOpen}
        onOpenChange={setReauthOpen}
        title={reauthTitle}
        description={reauthDescription}
        confirmLabel="Confirm"
        onConfirmed={async () => { if (reauthAction) await reauthAction(); }}
      />
    </div>
  );
}
