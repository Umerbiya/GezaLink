'use client';

import React, { useState, useTransition, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import {
  approveBoostRequest, rejectBoostRequest, errorMessage,
  type BoostRequestRow, type BoostRequestStats,
} from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  Zap, CheckCircle2, XCircle, Loader2, Landmark, ListChecks, Clock, Search, X, SearchX,
} from 'lucide-react';
import { ListingTabs } from './ListingTabs';
import { formatETB } from '@/lib/utils';
import { formatDate } from '@/components/users/user-meta';

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  confirmed: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  failed: 'bg-red-500/15 text-red-500 dark:text-red-400',
  refunded: 'bg-muted text-muted-foreground',
};

interface BoostRequestsQueueProps {
  initialRows: BoostRequestRow[];
  total: number;
  stats: BoostRequestStats;
  canReview: boolean;
}

export function BoostRequestsQueue({ initialRows, total, stats, canReview }: BoostRequestsQueueProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();

  const page = Number(searchParams.get('page') ?? '1') || 1;
  const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
  const status = searchParams.get('status') ?? '';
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
    startNav(() => {
      router.push(`${pathname}?${params.toString()}`, { scroll: false });
    });
  };

  useEffect(() => {
    if (searchInput === searchQuery) return;
    const t = setTimeout(() => updateParams({ search: searchInput || null }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const hasActiveFilters = Boolean(searchQuery || status);
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: null, status: null });
  };

  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<BoostRequestRow | null>(null);
  const [reason, setReason] = useState('');
  const [pending, startAction] = useTransition();

  const doApprove = (id: string) => {
    setError(null);
    setBusyId(id);
    startAction(async () => {
      const res = await approveBoostRequest(id);
      setBusyId(null);
      if (res.error) { setError(errorMessage(res.error)); return; }
      router.refresh();
    });
  };

  const doReject = () => {
    if (!rejectTarget) return;
    setError(null);
    startAction(async () => {
      const res = await rejectBoostRequest(rejectTarget.id, reason.trim() || undefined);
      if (res.error) { setError(errorMessage(res.error)); return; }
      setRejectTarget(null);
      setReason('');
      router.refresh();
    });
  };

  const columns: ColumnDef<BoostRequestRow>[] = React.useMemo(
    () => [
      {
        id: 'listing',
        header: 'Listing',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <Link href={`/dashboard/listings/${r.listing_id}`} className="flex items-center gap-3 group">
              <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                <Zap className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground line-clamp-1 group-hover:underline">{r.listing_title}</p>
                <p className="text-xs text-muted-foreground">{r.sub_city}, {r.city}</p>
              </div>
            </Link>
          );
        },
      },
      {
        id: 'requested_by',
        header: 'Requested by',
        cell: ({ row }) => <span className="text-sm text-muted-foreground">{row.original.requested_by}</span>,
      },
      {
        id: 'package',
        header: 'Package',
        cell: ({ row }) => <span className="text-sm">{row.original.package_label ?? `${row.original.duration_days} days`}</span>,
      },
      {
        id: 'amount',
        header: 'Amount',
        cell: ({ row }) => <span className="text-sm font-medium text-foreground">{row.original.amount ? formatETB(row.original.amount) : '—'}</span>,
      },
      {
        id: 'proof',
        header: 'Payment proof',
        cell: ({ row }) => {
          const r = row.original;
          if (!r.bank_name) return <span className="text-sm text-muted-foreground">—</span>;
          return (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Landmark className="h-3.5 w-3.5 shrink-0" />
              <span className="capitalize">{r.bank_name}</span>
              {r.bank_reference && <span className="font-mono text-xs">· {r.bank_reference}</span>}
            </span>
          );
        },
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const s = row.original.status;
          return (
            <Badge variant="secondary" className={`capitalize ${STATUS_STYLE[s] ?? ''}`}>
              {s === 'failed' ? 'rejected' : s}
            </Badge>
          );
        },
      },
      {
        id: 'created_at',
        header: 'Requested',
        cell: ({ row }) => <span className="text-sm text-muted-foreground">{formatDate(row.original.created_at)}</span>,
      },
      ...(canReview
        ? [
            {
              id: 'actions',
              header: () => <div className="text-right">Review</div>,
              cell: ({ row }: { row: { original: BoostRequestRow } }) => {
                const r = row.original;
                const rowBusy = busyId === r.id;
                if (r.status !== 'pending') {
                  return <div className="text-right text-xs text-muted-foreground">{r.approved_by ? `by ${r.approved_by}` : '—'}</div>;
                }
                return (
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white h-8"
                      disabled={pending && rowBusy}
                      onClick={() => doApprove(r.id)}
                    >
                      {pending && rowBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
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
                );
              },
            },
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busyId, pending, canReview]
  );

  return (
    <div className="space-y-6">
      <ListingTabs />

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Zap className="h-5 w-5 text-amber-500" /> Boost Requests
          </h1>
          <p className="text-sm text-muted-foreground">{total} owner-submitted bank-transfer boost payments.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="Total requests"
          value={stats.total}
          icon={ListChecks}
          tone="neutral"
          active={!status}
          onClick={() => updateParams({ status: null })}
        />
        <StatTile
          label="Pending review"
          value={stats.pending}
          icon={Clock}
          tone="amber"
          active={status === 'pending'}
          onClick={() => updateParams({ status: 'pending' })}
        />
        <StatTile
          label="Confirmed"
          value={stats.confirmed}
          icon={CheckCircle2}
          tone="emerald"
          active={status === 'confirmed'}
          onClick={() => updateParams({ status: 'confirmed' })}
        />
        <StatTile
          label="Rejected"
          value={stats.rejected}
          icon={XCircle}
          tone="red"
          active={status === 'failed'}
          onClick={() => updateParams({ status: 'failed' })}
        />
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by listing title…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={status || 'any'}
            onValueChange={(v: string | null) => v && updateParams({ status: v === 'any' ? null : v })}
          >
            <SelectTrigger className="h-9 w-[150px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any status</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="confirmed">Confirmed</SelectItem>
              <SelectItem value="failed">Rejected</SelectItem>
            </SelectContent>
          </Select>
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="text-muted-foreground">
              <X className="h-3.5 w-3.5" /> Clear
            </Button>
          )}
        </div>
      </div>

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
              <p className="text-sm font-medium text-foreground">No matching requests</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">Clear filters</Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <Zap className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No boost requests yet</p>
              <p className="text-xs text-muted-foreground">Owner bank-transfer boost requests will show up here.</p>
            </div>
          )
        }
      />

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
