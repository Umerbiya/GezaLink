'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  approveListing, rejectListing, renewListing, deleteListing,
  setListingMapVisibility,
  type ListingListItem,
} from '@Gezalink/api';
import {
  createColumnHelper, flexRender, getCoreRowModel, getFilteredRowModel,
  getPaginationRowModel, getSortedRowModel, useReactTable,
  type Column, type ColumnFiltersState, type SortingState,
} from '@tanstack/react-table';

type ListingAction = (id: string) => Promise<{ error?: { message?: string } | null }>;
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Plus, Building2, MapPin, TrendingUp, TrendingDown, MoreHorizontal,
  CheckCircle, XCircle, RefreshCw, XOctagon, Image as ImageIcon, ExternalLink,
  Trash2, ArrowUpDown, ChevronLeft, ChevronRight, Search, ChevronsLeft, ChevronsRight,
} from 'lucide-react';
import { ListingTabs } from './ListingTabs';
import { ListingStatusBadge, ListingTierBadge, SOURCE_LABELS } from './listing-meta';
import { formatETB } from '@/lib/utils';

const ADMIN_ROLES = ['super_admin', 'city_admin', 'subcity_admin'];
// Only these roles may flip the anti-leakage `show_map` guard (matches the
// setListingMapVisibility server action's own RBAC check).
const MAP_ADMIN_ROLES = ['super_admin', 'city_admin'];

const STATUSES = ['draft', 'pending_verification', 'active', 'expired', 'closed'];

interface ListingsTableProps {
  initialListings: ListingListItem[];
  total: number;
  subCities: { id: string; name: string; city: { name: string } }[];
  actorRole: string;
}

/** Sortable column header button. */
function SortHeader<TValue>({ label, column }: { label: string; column: Column<ListingListItem, TValue> }) {
  const sorted = column.getIsSorted();
  return (
    <button
      onClick={() => column.toggleSorting(sorted === 'asc')}
      className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors"
    >
      {label}
      <ArrowUpDown className={`h-3.5 w-3.5 ${sorted ? 'text-indigo-600 dark:text-indigo-400' : 'text-muted-foreground/70'}`} />
    </button>
  );
}

const columnHelper = createColumnHelper<ListingListItem>();

export function ListingsTable({ initialListings, subCities, actorRole }: ListingsTableProps) {
  const router = useRouter();
  const [data, setData] = useState<ListingListItem[]>(initialListings);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [globalFilter, setGlobalFilter] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isPending, startTransition] = React.useTransition();
  const isAdmin = ADMIN_ROLES.includes(actorRole);
  const canToggleMap = MAP_ADMIN_ROLES.includes(actorRole);

  const runAction = (id: string, fn: ListingAction) => {
    setBusyId(id);
    startTransition(async () => {
      const res = await fn(id);
      setBusyId(null);
      if (res?.error) {
        alert(res.error.message ?? 'Something went wrong.');
      } else {
        // Reflect the change locally, then refresh server data.
        router.refresh();
      }
    });
  };

  const handleReject = (id: string) => {
    const reason = window.prompt('Reason for rejection:');
    if (reason?.trim()) runAction(id, (lid) => rejectListing(lid, reason.trim()));
  };

  // Anti-leakage toggle — optimistically flips the row, then persists. Reverts
  // the local state if the server rejects the change.
  const handleToggleMap = (id: string, next: boolean) => {
    setBusyId(id);
    setData((prev) => prev.map((l) => (l.id === id ? { ...l, show_map: next } : l)));
    startTransition(async () => {
      const res = await setListingMapVisibility(id, next);
      setBusyId(null);
      if (res?.error) {
        alert(res.error.message ?? 'Could not update map visibility.');
        setData((prev) => prev.map((l) => (l.id === id ? { ...l, show_map: !next } : l)));
      } else {
        router.refresh();
      }
    });
  };

  const handleDelete = (listing: ListingListItem) => {
    if (!window.confirm(`Delete "${listing.title}"? This removes it from all listing views and cannot be undone.`)) return;
    runAction(listing.id, deleteListing);
  };

  const columns = useMemo(() => [
    columnHelper.accessor('title', {
      header: ({ column }) => <SortHeader label="Listing" column={column} />,
      cell: (info) => {
        const l = info.row.original;
        return (
          <Link href={`/dashboard/listings/${l.id}`} className="flex items-center gap-3 group">
            <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <Building2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground line-clamp-1 flex items-center gap-2 group-hover:underline">
                {l.title}
                {l.is_boosted && <span title="Boosted"><TrendingUp className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" /></span>}
                {l.is_demoted && <span title="Demoted"><TrendingDown className="h-3.5 w-3.5 text-red-500 dark:text-red-400" /></span>}
              </p>
              <p className="text-xs text-muted-foreground capitalize">{l.property_type} · {l.purpose}</p>
            </div>
          </Link>
        );
      },
    }),
    columnHelper.accessor((r) => Number(r.price), {
      id: 'price',
      header: ({ column }) => <SortHeader label="Price" column={column} />,
      cell: (info) => <span className="text-sm font-medium text-foreground">{formatETB(info.row.original.price)}</span>,
    }),
    columnHelper.accessor((r) => `${r.sub_city.city.name} / ${r.sub_city.name}`, {
      id: 'location',
      header: 'Location',
      filterFn: (row, _id, value) => row.original.sub_city.name === value,
      cell: (info) => (
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          {info.getValue()}
        </div>
      ),
    }),
    columnHelper.accessor('status', {
      header: ({ column }) => <SortHeader label="Status" column={column} />,
      cell: (info) => <ListingStatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('listing_tier', {
      header: 'Tier',
      cell: (info) => <ListingTierBadge tier={info.getValue()} />,
    }),
    columnHelper.accessor('listing_source', {
      header: 'Source',
      cell: (info) => <span className="text-xs text-muted-foreground">{SOURCE_LABELS[info.getValue()] ?? info.getValue()}</span>,
    }),
    columnHelper.accessor('show_map', {
      header: () => (
        <span className="inline-flex items-center gap-1.5" title="Exact map location visibility (anti-leakage guard)">
          <MapPin className="h-3.5 w-3.5" /> Map
        </span>
      ),
      cell: (info) => {
        const l = info.row.original;
        const on = !!l.show_map;
        if (!canToggleMap) {
          // Read-only for roles that can't govern leakage (e.g. subcity_admin).
          return (
            <Badge variant="outline" className={`text-xs ${on ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400' : 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20'}`}>
              {on ? 'Exact' : 'Area only'}
            </Badge>
          );
        }
        return (
          <div className="flex items-center gap-2">
            <Switch
              checked={on}
              disabled={isPending && busyId === l.id}
              onCheckedChange={(v) => handleToggleMap(l.id, v)}
              aria-label={on ? 'Hide exact map location' : 'Show exact map location'}
            />
            <span className="text-xs text-muted-foreground">{on ? 'Exact' : 'Area only'}</span>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: (info) => {
        const l = info.row.original;
        const rowBusy = isPending && busyId === l.id;
        return (
          <div className="flex items-center justify-end gap-1">
            <Link href={`/dashboard/listings/${l.id}`}>
              <Button variant="ghost" size="icon-sm" title="View details" className="text-muted-foreground hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-500/10">
                <ExternalLink className="h-4 w-4" />
              </Button>
            </Link>
            <Link href={`/dashboard/listings/${l.id}/media`}>
              <Button variant="ghost" size="icon-sm" title="Photos" className="text-muted-foreground hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-500/10">
                <ImageIcon className="h-4 w-4" />
              </Button>
            </Link>
            {l.status === 'active' && (
              <Button
                variant="ghost"
                size="icon-sm"
                title="Renew (30 days)"
                disabled={rowBusy}
                onClick={() => runAction(l.id, renewListing)}
                className="text-muted-foreground hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-500/10"
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" disabled={rowBusy} />}>
                <MoreHorizontal className="h-4 w-4" />
                <span className="sr-only">Open menu</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Actions</DropdownMenuLabel>
                  <DropdownMenuSeparator />

                  {l.status === 'pending_verification' && isAdmin && (
                    <>
                      <DropdownMenuItem onClick={() => runAction(l.id, approveListing)}>
                        <CheckCircle className="mr-2 h-4 w-4" /> Approve
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => handleReject(l.id)} variant="destructive">
                        <XCircle className="mr-2 h-4 w-4" /> Reject
                      </DropdownMenuItem>
                    </>
                  )}

                  {l.status === 'active' && (
                    <Link href={`/dashboard/listings/${l.id}/close`}>
                      <DropdownMenuItem variant="destructive">
                        <XOctagon className="mr-2 h-4 w-4" /> Close Deal
                      </DropdownMenuItem>
                    </Link>
                  )}

                  {!['active', 'pending_verification'].includes(l.status) && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => handleDelete(l)} variant="destructive">
                        <Trash2 className="mr-2 h-4 w-4" /> Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [isAdmin, canToggleMap, isPending, busyId]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnFilters, globalFilter },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onGlobalFilterChange: setGlobalFilter,
    globalFilterFn: (row, _id, value) =>
      row.original.title.toLowerCase().includes(String(value).toLowerCase()),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  // Keep local data in sync if the server prop changes (after router.refresh()).
  React.useEffect(() => setData(initialListings), [initialListings]);

  const statusFilter = (table.getColumn('status')?.getFilterValue() as string) ?? '';
  const locationFilter = (table.getColumn('location')?.getFilterValue() as string) ?? '';
  const rows = table.getRowModel().rows;

  return (
    <div className="space-y-6">
      <ListingTabs />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Listings</h1>
          <p className="text-sm text-muted-foreground">
            {table.getFilteredRowModel().rows.length} of {data.length} listings
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link href="/dashboard/listings/new">
            <Button>
              <Plus className="h-4 w-4" /> New Listing
            </Button>
          </Link>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            placeholder="Search listings by title…"
            className="h-10 pl-9 bg-card border-border text-foreground"
          />
        </div>

        <Select
          value={statusFilter || '__all__'}
          onValueChange={(v: string | null) =>
            table.getColumn('status')?.setFilterValue(v && v !== '__all__' ? v : undefined)}
        >
          <SelectTrigger className="w-44 h-10 bg-card border-border text-foreground">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border text-foreground">
            <SelectItem value="__all__" className="focus:bg-muted">All Statuses</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s} className="focus:bg-muted capitalize">{s.replace('_', ' ')}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={locationFilter || '__all__'}
          onValueChange={(v: string | null) =>
            table.getColumn('location')?.setFilterValue(v && v !== '__all__' ? v : undefined)}
        >
          <SelectTrigger className="w-52 h-10 bg-card border-border text-foreground">
            <SelectValue placeholder="All Sub-Cities" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border text-foreground">
            <SelectItem value="__all__" className="focus:bg-muted">All Sub-Cities</SelectItem>
            {subCities.map((sc) => (
              <SelectItem key={sc.id} value={sc.name} className="focus:bg-muted">
                {sc.city.name} → {sc.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Table */}
      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id} className="border-border hover:bg-transparent">
                  {hg.headers.map((header) => (
                    <TableHead key={header.id} className="text-muted-foreground first:pl-6 last:pr-6 last:text-right">
                      {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={columns.length} className="text-center py-16 text-muted-foreground">
                    <Building2 className="h-10 w-10 mx-auto mb-3 opacity-30" />
                    No listings match your filters.
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id} className="border-border hover:bg-muted/40">
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="first:pl-6 last:pr-6 last:text-right">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Pagination */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>Rows per page</span>
          <Select
            value={String(table.getState().pagination.pageSize)}
            onValueChange={(v: string | null) => v && table.setPageSize(Number(v))}
          >
            <SelectTrigger className="w-[72px] h-8 bg-card border-border text-foreground">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              {[10, 20, 50, 100].map((n) => (
                <SelectItem key={n} value={String(n)} className="focus:bg-muted">{n}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm text-muted-foreground">
            Page {table.getState().pagination.pageIndex + 1} of {Math.max(1, table.getPageCount())}
          </span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="h-8 w-8 border-border text-muted-foreground"
              onClick={() => table.setPageIndex(0)} disabled={!table.getCanPreviousPage()}>
              <ChevronsLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-8 w-8 border-border text-muted-foreground"
              onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-8 w-8 border-border text-muted-foreground"
              onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-8 w-8 border-border text-muted-foreground"
              onClick={() => table.setPageIndex(table.getPageCount() - 1)} disabled={!table.getCanNextPage()}>
              <ChevronsRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
