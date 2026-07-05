'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  approveListing, rejectListing, renewListing, boostListing, deleteListing,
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
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Plus, Edit2, Building2, MapPin, TrendingUp, TrendingDown, MoreHorizontal,
  CheckCircle, XCircle, RefreshCw, Zap, XOctagon, Image as ImageIcon, Trash2,
  ClipboardCheck, ArrowUpDown, ChevronLeft, ChevronRight, Search, ChevronsLeft, ChevronsRight,
} from 'lucide-react';

const ADMIN_ROLES = ['super_admin', 'city_admin', 'subcity_admin'];

const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20',
  active: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  pending_verification: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  expired: 'bg-red-500/10 text-red-400 border-red-500/20',
  closed: 'bg-zinc-500/10 text-zinc-500 border-zinc-600/20',
};

const TIER_COLORS: Record<string, string> = {
  tier_1_free: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  tier_2_premium: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
};

const SOURCE_LABELS: Record<string, string> = {
  subcity_admin_sourced: 'SubCity Admin',
  standard_broker_sourced: 'Standard Broker',
  premium_broker_sourced: 'Premium Broker',
  owner_self_listed: 'Owner',
};

const STATUSES = ['draft', 'pending_verification', 'active', 'expired', 'closed'];

function formatETB(price: string) {
  return new Intl.NumberFormat('en-ET', {
    style: 'currency', currency: 'ETB', maximumFractionDigits: 0,
  }).format(Number(price));
}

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
      className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-zinc-200 transition-colors"
    >
      {label}
      <ArrowUpDown className={`h-3.5 w-3.5 ${sorted ? 'text-indigo-400' : 'text-zinc-600'}`} />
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
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-zinc-800 flex items-center justify-center text-indigo-400 shrink-0">
              <Building2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-zinc-200 line-clamp-1 flex items-center gap-2">
                {l.title}
                {l.is_boosted && <span title="Boosted"><TrendingUp className="h-3.5 w-3.5 text-amber-400" /></span>}
                {l.is_demoted && <span title="Demoted"><TrendingDown className="h-3.5 w-3.5 text-red-400" /></span>}
              </p>
              <p className="text-xs text-zinc-500 capitalize">{l.property_type} · {l.purpose}</p>
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor((r) => Number(r.price), {
      id: 'price',
      header: ({ column }) => <SortHeader label="Price" column={column} />,
      cell: (info) => <span className="text-sm font-medium text-zinc-200">{formatETB(info.row.original.price)}</span>,
    }),
    columnHelper.accessor((r) => `${r.sub_city.city.name} / ${r.sub_city.name}`, {
      id: 'location',
      header: 'Location',
      filterFn: (row, _id, value) => row.original.sub_city.name === value,
      cell: (info) => (
        <div className="flex items-center gap-1.5 text-sm text-zinc-400">
          <MapPin className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
          {info.getValue()}
        </div>
      ),
    }),
    columnHelper.accessor('status', {
      header: ({ column }) => <SortHeader label="Status" column={column} />,
      cell: (info) => (
        <Badge variant="outline" className={`text-xs capitalize ${STATUS_COLORS[info.getValue()] ?? ''}`}>
          {info.getValue().replace('_', ' ')}
        </Badge>
      ),
    }),
    columnHelper.accessor('listing_tier', {
      header: 'Tier',
      cell: (info) => (
        <Badge variant="outline" className={`text-xs ${TIER_COLORS[info.getValue()] ?? ''}`}>
          {info.getValue() === 'tier_1_free' ? 'Free' : 'Premium'}
        </Badge>
      ),
    }),
    columnHelper.accessor('listing_source', {
      header: 'Source',
      cell: (info) => <span className="text-xs text-zinc-500">{SOURCE_LABELS[info.getValue()] ?? info.getValue()}</span>,
    }),
    columnHelper.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: (info) => {
        const l = info.row.original;
        const rowBusy = isPending && busyId === l.id;
        return (
          <div className="flex items-center justify-end gap-1">
            <Link href={`/dashboard/listings/${l.id}/media`}>
              <Button variant="ghost" size="icon" title="Photos" className="h-8 w-8 text-zinc-400 hover:text-indigo-400 hover:bg-indigo-400/10">
                <ImageIcon className="h-4 w-4" />
              </Button>
            </Link>
            <Link href={`/dashboard/listings/${l.id}/edit`}>
              <Button variant="ghost" size="icon" title="Edit" className="h-8 w-8 text-zinc-400 hover:text-indigo-400 hover:bg-indigo-400/10">
                <Edit2 className="h-4 w-4" />
              </Button>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger disabled={rowBusy} className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-zinc-800 text-zinc-400 focus:outline-none disabled:opacity-50">
                <span className="sr-only">Open menu</span>
                <MoreHorizontal className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="bg-zinc-950 border-zinc-800 text-zinc-100">
                <DropdownMenuLabel>Actions</DropdownMenuLabel>
                <DropdownMenuSeparator className="bg-zinc-800" />

                {l.status === 'pending_verification' && isAdmin && (
                  <>
                    <DropdownMenuItem onClick={() => runAction(l.id, approveListing)} className="focus:bg-emerald-500/20 focus:text-emerald-400 cursor-pointer">
                      <CheckCircle className="mr-2 h-4 w-4" /> Approve
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleReject(l.id)} className="focus:bg-red-500/20 focus:text-red-400 cursor-pointer">
                      <XCircle className="mr-2 h-4 w-4" /> Reject
                    </DropdownMenuItem>
                  </>
                )}

                {l.status === 'active' && (
                  <>
                    <DropdownMenuItem onClick={() => runAction(l.id, renewListing)} className="focus:bg-indigo-500/20 focus:text-indigo-400 cursor-pointer">
                      <RefreshCw className="mr-2 h-4 w-4" /> Renew (30 days)
                    </DropdownMenuItem>
                    {!l.is_boosted && isAdmin && (
                      <DropdownMenuItem onClick={() => runAction(l.id, boostListing)} className="focus:bg-amber-500/20 focus:text-amber-400 cursor-pointer">
                        <Zap className="mr-2 h-4 w-4" /> Boost (7 days)
                      </DropdownMenuItem>
                    )}
                  </>
                )}

                {l.status !== 'closed' && (
                  <>
                    <DropdownMenuSeparator className="bg-zinc-800" />
                    <Link href={`/dashboard/listings/${l.id}/close`}>
                      <DropdownMenuItem className="focus:bg-red-500/20 focus:text-red-400 cursor-pointer">
                        <XOctagon className="mr-2 h-4 w-4" /> Close Deal
                      </DropdownMenuItem>
                    </Link>
                  </>
                )}

                {!['active', 'pending_verification'].includes(l.status) && (
                  <>
                    <DropdownMenuSeparator className="bg-zinc-800" />
                    <DropdownMenuItem onClick={() => handleDelete(l)} className="focus:bg-red-500/20 focus:text-red-400 cursor-pointer">
                      <Trash2 className="mr-2 h-4 w-4" /> Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [isAdmin, isPending, busyId]);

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
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Listings</h1>
          <p className="text-sm text-zinc-400">
            {table.getFilteredRowModel().rows.length} of {data.length} listings
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isAdmin && (
            <Link href="/dashboard/listings/approvals">
              <Button variant="outline" className="border-amber-600/40 text-amber-300 hover:bg-amber-500/10 hover:text-amber-200">
                <ClipboardCheck className="mr-2 h-4 w-4" /> Approvals
              </Button>
            </Link>
          )}
          <Link href="/dashboard/listings/new">
            <Button className="bg-indigo-600 hover:bg-indigo-700 text-white">
              <Plus className="mr-2 h-4 w-4" /> New Listing
            </Button>
          </Link>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
          <Input
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            placeholder="Search listings by title…"
            className="h-10 pl-9 bg-zinc-900 border-zinc-800 text-zinc-100"
          />
        </div>

        <Select
          value={statusFilter || '__all__'}
          onValueChange={(v: string | null) =>
            table.getColumn('status')?.setFilterValue(v && v !== '__all__' ? v : undefined)}
        >
          <SelectTrigger className="w-44 h-10 bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectItem value="__all__" className="focus:bg-zinc-800">All Statuses</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s} className="focus:bg-zinc-800 capitalize">{s.replace('_', ' ')}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={locationFilter || '__all__'}
          onValueChange={(v: string | null) =>
            table.getColumn('location')?.setFilterValue(v && v !== '__all__' ? v : undefined)}
        >
          <SelectTrigger className="w-52 h-10 bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectValue placeholder="All Sub-Cities" />
          </SelectTrigger>
          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectItem value="__all__" className="focus:bg-zinc-800">All Sub-Cities</SelectItem>
            {subCities.map((sc) => (
              <SelectItem key={sc.id} value={sc.name} className="focus:bg-zinc-800">
                {sc.city.name} → {sc.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Table */}
      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id} className="border-zinc-800 hover:bg-transparent">
                  {hg.headers.map((header) => (
                    <TableHead key={header.id} className="text-zinc-400 first:pl-6 last:pr-6 last:text-right">
                      {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={columns.length} className="text-center py-16 text-zinc-500">
                    <Building2 className="h-10 w-10 mx-auto mb-3 opacity-30" />
                    No listings match your filters.
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id} className="border-zinc-800 hover:bg-zinc-800/40">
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
        <div className="flex items-center gap-2 text-sm text-zinc-500">
          <span>Rows per page</span>
          <Select
            value={String(table.getState().pagination.pageSize)}
            onValueChange={(v: string | null) => v && table.setPageSize(Number(v))}
          >
            <SelectTrigger className="w-[72px] h-8 bg-zinc-900 border-zinc-800 text-zinc-100">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
              {[10, 20, 50, 100].map((n) => (
                <SelectItem key={n} value={String(n)} className="focus:bg-zinc-800">{n}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm text-zinc-500">
            Page {table.getState().pagination.pageIndex + 1} of {Math.max(1, table.getPageCount())}
          </span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="h-8 w-8 border-zinc-800 text-zinc-300"
              onClick={() => table.setPageIndex(0)} disabled={!table.getCanPreviousPage()}>
              <ChevronsLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-8 w-8 border-zinc-800 text-zinc-300"
              onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-8 w-8 border-zinc-800 text-zinc-300"
              onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-8 w-8 border-zinc-800 text-zinc-300"
              onClick={() => table.setPageIndex(table.getPageCount() - 1)} disabled={!table.getCanNextPage()}>
              <ChevronsRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
