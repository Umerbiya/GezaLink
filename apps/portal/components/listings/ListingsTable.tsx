'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import React, { useState, useTransition, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import type { ListingListItem, ListingStats } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  Building2, MapPin, CheckCircle, RefreshCw, Eye, Clock,
  Search, X, SearchX,
} from 'lucide-react';
import { ListingTabs } from './ListingTabs';
import { ListingStatusBadge } from './listing-meta';
import { formatETB, daysUntil } from '@/lib/utils';

interface ListingsTableProps {
  initialListings: ListingListItem[];
  total: number;
  stats: ListingStats;
  subCities: { id: string; name: string; city: { name: string } }[];
}

export function ListingsTable({ initialListings, total, stats, subCities }: ListingsTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();

  const page = Number(searchParams.get('page') ?? '1') || 1;
  const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
  const status = searchParams.get('status') ?? '';
  const subCityId = searchParams.get('sub_city_id') ?? '';
  const expiring = searchParams.get('expiring') === 'true';
  const searchQuery = searchParams.get('search') ?? '';

  const [searchInput, setSearchInput] = useState(searchQuery);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the search box follows the URL parameter when it changes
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
    const t = setTimeout(() => {
      updateParams({ search: searchInput || null });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const hasActiveFilters = Boolean(searchQuery || status || subCityId || expiring);
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: null, status: null, sub_city_id: null, expiring: null });
  };

  const columns: ColumnDef<ListingListItem>[] = React.useMemo(
    () => [
      {
        accessorKey: 'title',
        header: 'Listing',
        cell: ({ row }) => {
          const l = row.original;
          return (
            <Link href={`/admin/moderation/listings/${l.id}`} className="flex items-center gap-3 group">
              <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                <Building2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground line-clamp-1 group-hover:underline">{l.title}</p>
                <ListingRefText value={l.reference_number} className="block" />
                <p className="text-xs text-muted-foreground capitalize">{l.property_type} &middot; {l.purpose}</p>
              </div>
            </Link>
          );
        },
      },
      {
        id: 'price',
        header: 'Price',
        cell: ({ row }) => <span className="text-sm font-medium text-foreground">{formatETB(row.original.price)}</span>,
      },
      {
        id: 'location',
        header: 'Location',
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            {row.original.sub_city.city.name} &rarr; {row.original.sub_city.name}
          </span>
        ),
      },
      {
        id: 'owner',
        header: 'Lister',
        cell: ({ row }) => {
          const o = row.original.owner;
          if (!o) return <span className="text-xs text-muted-foreground">—</span>;
          return (
            <Link href={`/admin/users/${o.id}`} className="text-sm text-foreground hover:underline">
              {o.full_name}
              {o.account_type === 'agency' && <span className="ml-1.5 text-xs text-muted-foreground">agency</span>}
            </Link>
          );
        },
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const l = row.original;
          // The listing-lifecycle cron (daily 02:00 UTC) transitions active → expired.
          // Derive effective status locally so rows show correctly in the up-to-24h gap
          // before the next cron run.
          const pastDue = l.status === 'active' && !!l.expires_at && new Date(l.expires_at) < new Date();
          const effectiveStatus = pastDue ? 'expired' : l.status;
          return (
            <div className="flex items-center gap-1.5">
              <ListingStatusBadge status={effectiveStatus} />
              {l.status === 'active' && !pastDue && l.expires_at && (
                <span
                  className="text-xs text-muted-foreground tabular-nums"
                  title={`Expires ${new Date(l.expires_at).toLocaleDateString()}`}
                >
                  {daysUntil(l.expires_at)}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'map',
        header: () => (
          <span className="inline-flex items-center gap-1.5" title="Whether the exact pin is shown to the public (the lister's own setting)">
            <MapPin className="h-3.5 w-3.5" /> Map
          </span>
        ),
        cell: ({ row }) => (
          <span className={`text-xs ${row.original.show_map ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}>
            {row.original.show_map ? 'Exact' : 'Area only'}
          </span>
        ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Review</div>,
        cell: ({ row }) => (
          <div className="flex items-center justify-end">
            <Link
              href={`/admin/moderation/listings/${row.original.id}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs text-foreground hover:bg-muted"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden />
              {row.original.status === 'pending_review' ? 'Review' : 'Open'}
            </Link>
          </div>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <ListingTabs />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Listings</h1>
          <p className="text-sm text-muted-foreground">{total} listings on the platform.</p>
        </div>
      </div>

      {/* Stat tiles — click to filter the table below */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="Total listings"
          value={stats.total}
          icon={Building2}
          tone="neutral"
          active={!status && !expiring}
          onClick={() => updateParams({ status: null, expiring: null })}
        />
        <StatTile
          label="Active"
          value={stats.active}
          icon={CheckCircle}
          tone="emerald"
          active={status === 'active' && !expiring}
          onClick={() => updateParams({ status: 'active', expiring: null })}
        />
        <StatTile
          label="Pending review"
          value={stats.pendingReview}
          icon={Clock}
          tone="amber"
          active={status === 'pending_review'}
          onClick={() => updateParams({ status: 'pending_review', expiring: null })}
        />
        <StatTile
          label="Expiring within 7d"
          value={stats.expiringSoon}
          icon={RefreshCw}
          tone="red"
          active={expiring}
          onClick={() => updateParams({ status: 'active', expiring: 'true' })}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by title or property ref…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={status || 'any'}
            onValueChange={(v: string | null) => v && updateParams({ status: v === 'any' ? null : v, expiring: null })}
          >
            <SelectTrigger className="h-9 w-[160px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any status</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="pending_payment">Pending payment</SelectItem>
              <SelectItem value="pending_review">Pending review</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="paused">Paused</SelectItem>
              <SelectItem value="under_offer">Under offer</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
              <SelectItem value="expired">Expired</SelectItem>
              <SelectItem value="rented">Rented</SelectItem>
              <SelectItem value="sold">Sold</SelectItem>
              <SelectItem value="removed">Removed</SelectItem>
              <SelectItem value="archived">Archived</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={subCityId || 'any'}
            onValueChange={(v: string | null) => v && updateParams({ sub_city_id: v === 'any' ? null : v })}
          >
            <SelectTrigger className="h-9 w-[180px]">
              <SelectValue placeholder="All sub-cities" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">All sub-cities</SelectItem>
              {subCities.map((sc) => (
                <SelectItem key={sc.id} value={sc.id}>
                  {sc.city.name} &rarr; {sc.name}
                </SelectItem>
              ))}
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
        data={initialListings}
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
              <p className="text-sm font-medium text-foreground">No matching listings</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">
                Clear filters
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <Building2 className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No listings yet</p>
              <p className="text-xs text-muted-foreground">Listings appear here once users post them.</p>
            </div>
          )
        }
      />
    </div>
  );
}
