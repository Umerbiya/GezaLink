'use client';

import React, { useState, useTransition, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useRealtimeTopics } from '@/hooks/use-realtime-topics';
import type { VerificationRow, VerificationStats } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  ShieldCheck, Search, ListChecks, Clock, Timer, AlertTriangle, X, SearchX, ChevronRight,
} from 'lucide-react';

interface VerificationsTableProps {
  initialRows: VerificationRow[];
  total: number;
  stats: VerificationStats;
  canVerify: boolean;
}

function AgingBadge({ hours }: { hours: number }) {
  const tone =
    hours < 24
      ? 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400'
      : hours < 72
        ? 'text-amber-600 bg-amber-500/10 dark:text-amber-400'
        : 'text-red-600 bg-red-500/10 dark:text-red-400';
  const label = hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${tone}`}>
      {label}
    </span>
  );
}

export function VerificationsTable({ initialRows, total, stats, canVerify }: VerificationsTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();

  const page = Number(searchParams.get('page') ?? '1') || 1;
  const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
  const aging = searchParams.get('aging') ?? '';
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

  // §6.2 / P14 — live queue: re-run the server query whenever a deal's
  // verification state changes (closed, verified, or rejected elsewhere).
  //
  // This was a Supabase Realtime subscription on `listing_transactions`. It
  // returned nothing for some time before this: RLS was enabled on that table
  // with zero policies and no grant to `anon`/`authenticated`, so the channel
  // subscribed and no row ever arrived — the table was only ever refreshed by
  // navigation.
  //
  // Phase 5 replaces it with `GET /v1/events?topics=verifications:all`, fed by
  // a `pg_notify` trigger on `listing_transactions` INSERT/UPDATE/DELETE
  // (`20260929120000_realtime_notify_triggers`). There is one global topic —
  // `apps/api/src/realtime/authorize.ts` is what restricts it to
  // `super_admin`/`city_finance`, since RLS no longer does.
  useRealtimeTopics(['verifications:all'], useCallback(() => router.refresh(), [router]));

  const hasActiveFilters = Boolean(searchQuery || aging);
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: null, aging: null });
  };

  const columns: ColumnDef<VerificationRow>[] = React.useMemo(
    () => [
      {
        accessorKey: 'listing',
        header: 'Listing',
        cell: ({ row }) => (
          <p className="text-sm font-medium text-foreground max-w-[220px] truncate" title={row.original.listing}>
            {row.original.listing}
          </p>
        ),
      },
      {
        accessorKey: 'closer',
        header: 'Closed by',
        cell: ({ row }) => <span className="text-sm text-muted-foreground">{row.original.closer}</span>,
      },
      {
        accessorKey: 'closing_price',
        header: 'Closing price',
        cell: ({ row }) => (
          <span className="text-sm font-medium text-foreground tabular-nums">{formatETB(row.original.closing_price)}</span>
        ),
      },
      {
        id: 'method',
        header: 'Method / Ref',
        cell: ({ row }) => (
          <div className="text-sm text-muted-foreground">
            <span className="capitalize">{row.original.payment_channel?.replace(/_/g, ' ') ?? '—'}</span>
            {row.original.payment_reference && (
              <span className="ml-1.5 font-mono text-xs">· {row.original.payment_reference}</span>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'aging_hours',
        header: 'Aging',
        cell: ({ row }) => <AgingBadge hours={row.original.aging_hours} />,
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Review</div>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Link
              href={`/admin/finance/verifications/${row.original.id}`}
              className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
            >
              {canVerify ? 'Review' : 'View'}
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ),
      },
    ],
    [canVerify],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <ShieldCheck className="h-6 w-6 text-indigo-500" /> Financial Verification
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Deals awaiting payment verification before their invoice is issued.
          </p>
        </div>
      </div>

      {/* Stat tiles — click to filter the table below */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="Pending review"
          value={stats.total}
          icon={ListChecks}
          tone="neutral"
          active={!aging}
          onClick={() => updateParams({ aging: null })}
        />
        <StatTile
          label="Fresh (< 24h)"
          value={stats.fresh}
          icon={Clock}
          tone="emerald"
          active={aging === 'fresh'}
          onClick={() => updateParams({ aging: 'fresh' })}
        />
        <StatTile
          label="Watching (24–72h)"
          value={stats.watching}
          icon={Timer}
          tone="amber"
          active={aging === 'watching'}
          onClick={() => updateParams({ aging: 'watching' })}
        />
        <StatTile
          label="Overdue (> 72h)"
          value={stats.overdue}
          icon={AlertTriangle}
          tone="red"
          active={aging === 'overdue'}
          onClick={() => updateParams({ aging: 'overdue' })}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by listing or closer…"
            className="pl-9 h-9"
          />
        </div>
        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="text-muted-foreground self-start sm:self-auto">
            <X className="h-3.5 w-3.5" /> Clear
          </Button>
        )}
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
              <p className="text-sm font-medium text-foreground">No matching deals</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">
                Clear filters
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <ShieldCheck className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">Nothing awaiting verification</p>
              <p className="text-xs text-muted-foreground">Closed deals will show up here once payment needs review.</p>
            </div>
          )
        }
      />
    </div>
  );
}
