'use client';

import React, { useMemo, useState, useTransition, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { formatETB } from '@Gezalink/core-sdk';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  Search, X, ScrollText, ChevronRight, ShieldCheck, Clock, XCircle,
  MapPin, Building2, ReceiptText, SearchX,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// The list shape mirrors the serialized rows from `getTransactions`. Money
// fields arrive as strings (Decimal-safe) and must be formatted via formatETB.
// ---------------------------------------------------------------------------
export interface TransactionRow {
  id: string;
  closing_price: string;
  total_commission: string | null;
  closed_at: string | Date;
  listing_source: string;
  verification_status: 'pending_financial_verification' | 'verified' | 'rejected' | 'correction_requested' | 'abandoned';
  listing: {
    title: string;
    property_type: string;
    purpose: string;
    sub_city: { name: string } | null;
    owner: { full_name: string };
    local_broker: { profile: { full_name: string } } | null;
  };
  executed_by: { full_name: string; role: string };
}

interface TransactionsTableProps {
  transactions: TransactionRow[];
  total: number;
  subCities: { id: string; name: string; city: { name: string } }[];
  actorRole: string;
  currentSubCity?: string;
}

const humanize = (s: string) => s.replace(/_/g, ' ');

const SOURCE_LABEL: Record<string, string> = {
  owner_self_listed: 'Owner self-listed',
  subcity_admin_sourced: 'SubCity sourced',
  standard_broker_sourced: 'Standard broker',
  verified_broker_sourced: 'Verified broker',
  premium_broker_sourced: 'Premium broker',
};

/** Deals finance sent back, abandoned, or (legacy) rejected: none of them is moving toward verified. */
const SENT_BACK = new Set<string>(['correction_requested', 'rejected', 'abandoned']);

function VerificationBadge({ status }: { status: TransactionRow['verification_status'] }) {
  if (status === 'verified') {
    return (
      <Badge variant="outline" className="gap-1 border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
        <ShieldCheck className="h-3 w-3" /> Verified
      </Badge>
    );
  }
  if (status === 'rejected' || status === 'abandoned') {
    return (
      <Badge variant="outline" className="gap-1 border-red-500/20 bg-red-500/10 text-red-600 dark:text-red-400">
        <XCircle className="h-3 w-3" /> {status === 'abandoned' ? 'Abandoned' : 'Rejected'}
      </Badge>
    );
  }
  if (status === 'correction_requested') {
    return (
      <Badge variant="outline" className="gap-1 border-orange-500/20 bg-orange-500/10 text-orange-600 dark:text-orange-400">
        <Clock className="h-3 w-3" /> Needs correction
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1 border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400">
      <Clock className="h-3 w-3" /> Pending
    </Badge>
  );
}

export function TransactionsTable({
  transactions,
  total,
  subCities,
  actorRole,
  currentSubCity,
}: TransactionsTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();

  const canFilterSubCity = actorRole === 'super_admin' || actorRole === 'city_admin' || actorRole === 'city_finance';

  // Client-side filter state (the sub-city filter is server-driven via the URL
  // because getTransactions hard-scopes the query by sub-city).
  const [searchInput, setSearchInput] = useState('');
  const [status, setStatus] = useState<'all' | TransactionRow['verification_status']>('all');
  const [purpose, setPurpose] = useState<'all' | 'rent' | 'sale'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Reset to the first page whenever a filter changes.
  useEffect(() => setPage(1), [searchInput, status, purpose]);

  const updateSubCity = (v: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (v && v !== '__all__') params.set('sub_city_id', v);
    else params.delete('sub_city_id');
    startNav(() => router.push(`${pathname}?${params.toString()}`, { scroll: false }));
  };

  const stats = useMemo(() => {
    let verified = 0, pending = 0, rejected = 0;
    let closedValue = 0, commission = 0;
    for (const t of transactions) {
      if (t.verification_status === 'verified') verified++;
      else if (SENT_BACK.has(t.verification_status)) rejected++;
      else pending++;
      closedValue += Number(t.closing_price) || 0;
      commission += Number(t.total_commission) || 0;
    }
    return { verified, pending, rejected, closedValue, commission };
  }, [transactions]);

  const filtered = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return transactions.filter((t) => {
      // The "Needs correction / ended" tile groups every sent-back or ended deal.
      if (status === 'correction_requested' ? !SENT_BACK.has(t.verification_status) : status !== 'all' && t.verification_status !== status) return false;
      if (purpose !== 'all' && t.listing.purpose !== purpose) return false;
      if (q) {
        const hay = [
          t.listing.title,
          t.listing.owner.full_name,
          t.executed_by.full_name,
          t.listing.local_broker?.profile.full_name ?? '',
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, searchInput, status, purpose]);

  const paged = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page, pageSize],
  );

  const hasActiveFilters = Boolean(searchInput || status !== 'all' || purpose !== 'all');
  const clearFilters = () => {
    setSearchInput('');
    setStatus('all');
    setPurpose('all');
  };

  const columns: ColumnDef<TransactionRow>[] = useMemo(
    () => [
      {
        accessorKey: 'listing',
        header: 'Property',
        cell: ({ row }) => {
          const t = row.original;
          return (
            <div className="min-w-0">
              <Link
                href={`/admin/transactions/${t.id}`}
                className="text-sm font-medium text-foreground hover:underline line-clamp-1"
                title={t.listing.title}
              >
                {t.listing.title}
              </Link>
              <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline" className="text-[10px] capitalize">
                  {humanize(t.listing.property_type)}
                </Badge>
                {t.listing.sub_city && (
                  <span className="inline-flex items-center gap-1 truncate">
                    <MapPin className="h-3 w-3 shrink-0" /> {t.listing.sub_city.name}
                  </span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'closing_price',
        header: () => <div className="text-right">Closing price</div>,
        cell: ({ row }) => (
          <div className="text-right text-sm font-medium tabular-nums text-foreground">
            {formatETB(row.original.closing_price)}
          </div>
        ),
      },
      {
        accessorKey: 'total_commission',
        header: () => <div className="text-right">Commission</div>,
        cell: ({ row }) => (
          <div className="text-right text-sm tabular-nums text-muted-foreground">
            {row.original.total_commission ? formatETB(row.original.total_commission) : '—'}
          </div>
        ),
      },
      {
        id: 'purpose',
        header: 'Purpose',
        cell: ({ row }) => (
          <Badge
            variant={row.original.listing.purpose === 'sale' ? 'default' : 'secondary'}
            className="capitalize"
          >
            {row.original.listing.purpose}
          </Badge>
        ),
      },
      {
        accessorKey: 'verification_status',
        header: 'Status',
        cell: ({ row }) => <VerificationBadge status={row.original.verification_status} />,
      },
      {
        accessorKey: 'closed_at',
        header: 'Closed',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground whitespace-nowrap">
            {new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', year: 'numeric' })
              .format(new Date(row.original.closed_at))}
          </span>
        ),
      },
      {
        id: 'executed_by',
        header: 'Executed by',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="text-sm text-foreground truncate">{row.original.executed_by.full_name}</p>
            <p className="text-xs capitalize text-muted-foreground">
              {humanize(row.original.executed_by.role)}
            </p>
          </div>
        ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Ledger</div>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Link href={`/admin/transactions/${row.original.id}`}>
              <Button variant="ghost" size="sm" className="text-muted-foreground">
                View <ChevronRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Transactions</h1>
          <p className="text-sm text-muted-foreground">
            {total} closed {total === 1 ? 'deal' : 'deals'} across your jurisdiction — with the full
            commission ledger for each.
          </p>
        </div>
        <div className="rounded-xl bg-card px-4 py-2.5 ring-1 ring-foreground/10 text-right">
          <p className="text-xs text-muted-foreground">Total closing value</p>
          <p className="text-lg font-semibold tabular-nums text-foreground">
            {formatETB(stats.closedValue.toFixed(2))}
          </p>
        </div>
      </div>

      {/* Stat tiles — click to filter by verification status */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="All deals"
          value={total}
          icon={ScrollText}
          tone="neutral"
          active={status === 'all'}
          onClick={() => setStatus('all')}
        />
        <StatTile
          label="Verified"
          value={stats.verified}
          icon={ShieldCheck}
          tone="emerald"
          active={status === 'verified'}
          onClick={() => setStatus('verified')}
        />
        <StatTile
          label="Pending verification"
          value={stats.pending}
          icon={Clock}
          tone="amber"
          active={status === 'pending_financial_verification'}
          onClick={() => setStatus('pending_financial_verification')}
        />
        <StatTile
          label="Needs correction / ended"
          value={stats.rejected}
          icon={XCircle}
          tone="red"
          active={status === 'correction_requested'}
          onClick={() => setStatus('correction_requested')}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search property, owner, or executor…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={purpose} onValueChange={(v: string | null) => v && setPurpose(v as typeof purpose)}>
            <SelectTrigger className="h-9 w-[130px]">
              <SelectValue placeholder="Purpose" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any purpose</SelectItem>
              <SelectItem value="rent">Rent</SelectItem>
              <SelectItem value="sale">Sale</SelectItem>
            </SelectContent>
          </Select>
          {canFilterSubCity && subCities.length > 0 && (
            <Select value={currentSubCity || '__all__'} onValueChange={updateSubCity}>
              <SelectTrigger className="h-9 w-[180px]">
                <SelectValue placeholder="All sub-cities" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All sub-cities</SelectItem>
                {subCities.map((sc) => (
                  <SelectItem key={sc.id} value={sc.id}>
                    {sc.city.name} &rarr; {sc.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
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
        data={paged}
        isLoading={isNavPending}
        pagination={{
          page,
          pageSize,
          total: filtered.length,
          onPageChange: setPage,
          onPageSizeChange: (size) => { setPageSize(size); setPage(1); },
        }}
        emptyState={
          hasActiveFilters ? (
            <div className="flex flex-col items-center gap-2 py-6">
              <SearchX className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No matching transactions</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">
                Clear filters
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <ReceiptText className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No transactions yet</p>
              <p className="text-xs text-muted-foreground">Closed deals will appear here once reps record them.</p>
            </div>
          )
        }
      />
    </div>
  );
}
