'use client';

import React, { useState, useTransition, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import {
  renewListing, deleteListing, closeListing, reopenListing,
  setListingMapVisibility, approveListing, rejectListing, errorMessage,
  type ListingListItem, type ListingStats,
} from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  Plus, Building2, MapPin, TrendingUp, TrendingDown, MoreHorizontal,
  CheckCircle, XCircle, RefreshCw, XOctagon, Eye, Pencil, Clock, Trash2,
  Search, X, SearchX, Loader2, ShieldAlert,
} from 'lucide-react';
import { ListingTabs } from './ListingTabs';
import { ListingStatusBadge, ListingTierBadge, SOURCE_LABELS } from './listing-meta';
import { formatETB, daysUntil } from '@/lib/utils';

const MAP_ADMIN_ROLES = ['super_admin', 'city_admin'];
const APPROVAL_ROLES = ['super_admin', 'city_admin', 'subcity_admin'];

interface ListingsTableProps {
  initialListings: ListingListItem[];
  total: number;
  stats: ListingStats;
  subCities: { id: string; name: string; city: { name: string } }[];
  actorRole: string;
}

export function ListingsTable({ initialListings, total, stats, subCities, actorRole }: ListingsTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();
  const canToggleMap = MAP_ADMIN_ROLES.includes(actorRole);
  const canApprove = APPROVAL_ROLES.includes(actorRole);

  const page = Number(searchParams.get('page') ?? '1') || 1;
  const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
  const status = searchParams.get('status') ?? '';
  const tier = searchParams.get('tier') ?? '';
  const subCityId = searchParams.get('sub_city_id') ?? '';
  const expiring = searchParams.get('expiring') === 'true';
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
    const t = setTimeout(() => {
      updateParams({ search: searchInput || null });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [, startAction] = useTransition();
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ListingListItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<ListingListItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);

  const runAction = (id: string, fn: (id: string) => Promise<{ error?: unknown }>) => {
    setActionError(null);
    setBusyId(id);
    startAction(async () => {
      const res = await fn(id);
      setBusyId(null);
      if (res?.error) {
        setActionError(errorMessage(res.error));
      } else {
        router.refresh();
      }
    });
  };

  const handleToggleMap = (id: string, next: boolean) => {
    setActionError(null);
    setBusyId(id);
    startAction(async () => {
      const res = await setListingMapVisibility(id, next);
      setBusyId(null);
      if (res?.error) {
        setActionError(errorMessage(res.error));
      } else {
        router.refresh();
      }
    });
  };

  const handleDelete = () => {
    if (!deleteTarget) return;
    setActionError(null);
    setDeleting(true);
    startAction(async () => {
      const res = await deleteListing(deleteTarget.id);
      setDeleting(false);
      if (res.error) {
        setActionError(errorMessage(res.error));
      } else {
        setDeleteTarget(null);
        router.refresh();
      }
    });
  };

  const handleReject = () => {
    if (!rejectTarget || !rejectReason.trim()) return;
    setActionError(null);
    setRejecting(true);
    startAction(async () => {
      const res = await rejectListing(rejectTarget.id, rejectReason.trim());
      setRejecting(false);
      if (res.error) {
        setActionError(errorMessage(res.error));
      } else {
        setRejectTarget(null);
        setRejectReason('');
        router.refresh();
      }
    });
  };

  const hasActiveFilters = Boolean(searchQuery || status || tier || subCityId || expiring);
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: null, status: null, tier: null, sub_city_id: null, expiring: null });
  };

  const columns: ColumnDef<ListingListItem>[] = React.useMemo(
    () => [
      {
        accessorKey: 'title',
        header: 'Listing',
        cell: ({ row }) => {
          const l = row.original;
          return (
            <Link href={`/admin/listings/${l.id}`} className="flex items-center gap-3 group">
              <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                <Building2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground line-clamp-1 flex items-center gap-2 group-hover:underline">
                  {l.title}
                  {l.is_boosted && <span title="Boosted"><TrendingUp className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400 shrink-0" /></span>}
                  {l.is_demoted && <span title="Demoted"><TrendingDown className="h-3.5 w-3.5 text-red-500 dark:text-red-400 shrink-0" /></span>}
                </p>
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
              {l.reverification_flagged_at && (
                <span
                  className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400"
                  title={`Flagged for re-verification after a ghosted offer expired on ${new Date(l.reverification_flagged_at).toLocaleDateString()}`}
                >
                  <ShieldAlert className="h-3 w-3" /> Re-verify
                </span>
              )}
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
        accessorKey: 'listing_tier',
        header: 'Tier',
        cell: ({ row }) => <ListingTierBadge tier={row.original.listing_tier} />,
      },
      {
        accessorKey: 'listing_source',
        header: 'Source',
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {SOURCE_LABELS[row.original.listing_source] ?? row.original.listing_source}
          </span>
        ),
      },
      {
        id: 'map',
        header: () => (
          <span className="inline-flex items-center gap-1.5" title="Exact map location visibility (anti-leakage guard)">
            <MapPin className="h-3.5 w-3.5" /> Map
          </span>
        ),
        cell: ({ row }) => {
          const l = row.original;
          const on = !!l.show_map;
          if (!canToggleMap) {
            return (
              <span className={`text-xs ${on ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}>
                {on ? 'Exact' : 'Area only'}
              </span>
            );
          }
          return (
            <div className="flex items-center gap-2">
              <Switch
                checked={on}
                disabled={busyId === l.id}
                onCheckedChange={(v) => handleToggleMap(l.id, v)}
                aria-label={on ? 'Hide exact map location' : 'Show exact map location'}
              />
              <span className="text-xs text-muted-foreground">{on ? 'Exact' : 'Area only'}</span>
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const l = row.original;
          const rowBusy = busyId === l.id;
          return (
            <div className="flex items-center justify-end gap-1">
              {l.status === 'active' && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="Renew (30 days)"
                  disabled={rowBusy}
                  onClick={() => runAction(l.id, renewListing)}
                  className="text-muted-foreground hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-500/10"
                >
                  {rowBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                </Button>
              )}
              {l.status === 'pending_verification' && canApprove && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="Approve listing"
                  disabled={rowBusy}
                  onClick={() => runAction(l.id, approveListing)}
                  className="text-muted-foreground hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-500/10"
                >
                  {rowBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" disabled={rowBusy} />}>
                  <MoreHorizontal className="h-4 w-4" />
                  <span className="sr-only">Open menu</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Actions</DropdownMenuLabel>
                    <DropdownMenuSeparator />

                    <DropdownMenuItem onClick={() => router.push(`/admin/listings/${l.id}`)}>
                      <Eye className="mr-2 h-4 w-4" /> View Detail
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push(`/admin/listings/${l.id}/edit`)}>
                      <Pencil className="mr-2 h-4 w-4" /> Edit
                    </DropdownMenuItem>

                    {l.status === 'pending_verification' && canApprove && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => runAction(l.id, approveListing)}
                          className="text-emerald-600 focus:bg-emerald-500/10 focus:text-emerald-600 dark:text-emerald-400 dark:focus:text-emerald-400 [&_svg]:text-emerald-600 dark:[&_svg]:text-emerald-400"
                        >
                          <CheckCircle className="mr-2 h-4 w-4" /> Approve
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => { setActionError(null); setRejectTarget(l); setRejectReason(''); }}
                          className="text-destructive focus:bg-destructive/10 focus:text-destructive [&_svg]:text-destructive"
                        >
                          <XCircle className="mr-2 h-4 w-4" /> Reject
                        </DropdownMenuItem>
                      </>
                    )}

                    {['active', 'under_offer', 'reserved'].includes(l.status) && (actorRole === 'subcity_admin' || actorRole === 'city_admin' || actorRole === 'super_admin') && (
                      <DropdownMenuItem
                        onClick={() => router.push(`/admin/listings/${l.id}/close`)}
                        className="text-amber-600 focus:bg-amber-500/10 focus:text-amber-600 dark:text-amber-400 dark:focus:text-amber-400 [&_svg]:text-amber-600 dark:[&_svg]:text-amber-400"
                      >
                        <XOctagon className="mr-2 h-4 w-4" /> Close Deal
                      </DropdownMenuItem>
                    )}

                    {l.status === 'active' && (
                      <DropdownMenuItem
                        onClick={() => runAction(l.id, closeListing)}
                        className="text-amber-600 focus:bg-amber-500/10 focus:text-amber-600 dark:text-amber-400 dark:focus:text-amber-400 [&_svg]:text-amber-600 dark:[&_svg]:text-amber-400"
                      >
                        <XCircle className="mr-2 h-4 w-4" /> Close
                      </DropdownMenuItem>
                    )}
                    {l.status === 'closed' && (
                      <DropdownMenuItem
                        onClick={() => runAction(l.id, reopenListing)}
                        className="text-emerald-600 focus:bg-emerald-500/10 focus:text-emerald-600 dark:text-emerald-400 dark:focus:text-emerald-400 [&_svg]:text-emerald-600 dark:[&_svg]:text-emerald-400"
                      >
                        <CheckCircle className="mr-2 h-4 w-4" /> Active
                      </DropdownMenuItem>
                    )}

                    {!['active', 'pending_verification'].includes(l.status) && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => { setActionError(null); setDeleteTarget(l); }}
                          variant="destructive"
                        >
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
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busyId, canToggleMap, actorRole, router]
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
        <Link href="/admin/listings/new">
          <Button className="shrink-0">
            <Plus className="h-4 w-4" /> New Listing
          </Button>
        </Link>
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
          label="Pending approval"
          value={stats.pendingVerification}
          icon={Clock}
          tone="amber"
          active={status === 'pending_verification'}
          onClick={() => updateParams({ status: 'pending_verification', expiring: null })}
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

      {actionError && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {actionError}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search listings by title…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={status || 'any'}
            onValueChange={(v: string | null) => v && updateParams({ status: v === 'any' ? null : v, expiring: null })}
          >
            <SelectTrigger className="h-9 w-[150px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any status</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="pending_verification">Pending Approval</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="expired">Expired</SelectItem>
              <SelectItem value="closed">Closed</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={tier || 'any'}
            onValueChange={(v: string | null) => v && updateParams({ tier: v === 'any' ? null : v })}
          >
            <SelectTrigger className="h-9 w-[130px]">
              <SelectValue placeholder="Tier" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any tier</SelectItem>
              <SelectItem value="tier_1_free">Free</SelectItem>
              <SelectItem value="tier_2_premium">Premium</SelectItem>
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
              <p className="text-xs text-muted-foreground">Get started by creating the first listing.</p>
              <Link href="/admin/listings/new">
                <Button size="sm" className="mt-1">
                  <Plus className="h-4 w-4" /> New Listing
                </Button>
              </Link>
            </div>
          )
        }
      />

      {/* Delete confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(v) => { if (!v && !deleting) { setDeleteTarget(null); setActionError(null); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-4 w-4" /> Delete listing
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{' '}
              <span className="font-medium text-foreground">{deleteTarget?.title}</span>? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
            If this listing has any shortlists, inquiries, showings, offers, a transaction, a lease, or an ownership-verification
            submission, it is <span className="font-medium">closed and archived</span> (soft-deleted) instead of
            permanently removed. Otherwise it&apos;s deleted outright and its photos are removed from storage.
          </div>

          {actionError && (
            <p className="text-sm text-destructive">{actionError}</p>
          )}

          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              onClick={() => { setDeleteTarget(null); setActionError(null); }}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
              Delete listing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject confirmation */}
      <Dialog open={!!rejectTarget} onOpenChange={(v) => { if (!v && !rejecting) { setRejectTarget(null); setRejectReason(''); setActionError(null); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <XCircle className="h-4 w-4" /> Reject listing
            </DialogTitle>
            <DialogDescription>
              Provide a reason for rejecting{' '}
              <span className="font-medium text-foreground">{rejectTarget?.title}</span>.
              The submitter will be notified and can fix and resubmit.
            </DialogDescription>
          </DialogHeader>

          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g. Missing photos, incorrect price, incomplete description…"
            rows={3}
            className="resize-none"
          />

          {actionError && (
            <p className="text-sm text-destructive">{actionError}</p>
          )}

          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              onClick={() => { setRejectTarget(null); setRejectReason(''); setActionError(null); }}
              disabled={rejecting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleReject}
              disabled={rejecting || !rejectReason.trim()}
            >
              {rejecting && <Loader2 className="h-4 w-4 animate-spin" />}
              Reject listing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
