'use client';

import React, { useState, useTransition, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import type { BrokerListItem, BrokerStats } from '@Gezalink/api';
import { deleteBroker, toggleBrokerStatus, errorMessage } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  Plus, Search, Shield, MapPin, AlertTriangle, Star, CheckCircle2, Building2,
  MoreHorizontal, ExternalLink, Trash2, Snowflake, Loader2, XCircle, X, Users, SearchX,
} from 'lucide-react';
import { BrokerTabs } from './BrokerTabs';
import { UserAvatar, StatusBadge, formatDateShort } from '@/components/users/user-meta';
import { TierBadge } from './broker-meta';

interface BrokersTableProps {
  initialBrokers: BrokerListItem[];
  total: number;
  stats: BrokerStats;
  subCities: { id: string; name: string; city: { name: string } }[];
  actorRole: string;
}

export function BrokersTable({ initialBrokers, total, stats, subCities, actorRole }: BrokersTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();

  const page = Number(searchParams.get('page') ?? '1') || 1;
  const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
  const status = searchParams.get('status') ?? 'active';
  const tier = searchParams.get('tier') ?? '';
  const subCityId = searchParams.get('sub_city_id') ?? '';
  const flagged = searchParams.get('flagged') === 'true';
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
  const [deleteTarget, setDeleteTarget] = useState<BrokerListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const handleToggleStatus = (broker: BrokerListItem) => {
    setActionError(null);
    setBusyId(broker.id);
    startAction(async () => {
      const res = await toggleBrokerStatus(broker.id, !broker.is_active);
      setBusyId(null);
      if (res.error) {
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
      const res = await deleteBroker(deleteTarget.id);
      setDeleting(false);
      if (res.error) {
        setActionError(errorMessage(res.error));
      } else {
        setDeleteTarget(null);
        router.refresh();
      }
    });
  };

  const hasActiveFilters = Boolean(searchQuery || tier || subCityId || flagged || status !== 'active');
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: null, status: null, tier: null, sub_city_id: null, flagged: null });
  };

  const canManage = actorRole === 'subcity_admin' || actorRole === 'city_admin' || actorRole === 'super_admin';

  const columns: ColumnDef<BrokerListItem>[] = React.useMemo(
    () => [
      {
        accessorKey: 'full_name',
        header: 'Broker',
        cell: ({ row }) => {
          const broker = row.original;
          return (
            <div className="flex items-center gap-3">
              <UserAvatar id={broker.id} name={broker.full_name} size="sm" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground flex items-center gap-1.5 truncate">
                  {broker.full_name}
                  {broker.compliance_flag && (
                    <span title="Compliance flag active">
                      <AlertTriangle className="h-3.5 w-3.5 text-red-500 dark:text-red-400 shrink-0" />
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground font-mono">{broker.phone_number}</p>
              </div>
            </div>
          );
        },
      },
      {
        id: 'location',
        header: 'Location',
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            {row.original.primary_sub_city.name}
          </span>
        ),
      },
      {
        accessorKey: 'tier',
        header: 'Tier',
        cell: ({ row }) => <TierBadge tier={row.original.tier} />,
      },
      {
        id: 'properties',
        header: 'Properties',
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
            <Building2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            {row.original.listing_count}
          </span>
        ),
      },
      {
        accessorKey: 'performance_rating',
        header: 'Rating',
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1 text-sm font-medium text-foreground">
            <Star className="h-3.5 w-3.5 text-amber-500 fill-amber-500 shrink-0" />
            {row.original.performance_rating}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => <StatusBadge active={row.original.is_active} />,
      },
      {
        accessorKey: 'created_at',
        header: 'Joined',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{formatDateShort(row.original.created_at)}</span>
        ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const broker = row.original;
          return (
            <div className="flex items-center justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" disabled={busyId === broker.id} />}>
                  {busyId === broker.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <MoreHorizontal className="h-4 w-4" />
                  )}
                  <span className="sr-only">Open menu</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Actions</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => router.push(`/dashboard/brokers/${broker.id}`)}>
                      <ExternalLink className="mr-2 h-4 w-4" /> View detail
                    </DropdownMenuItem>
                    {broker.is_active ? (
                      <DropdownMenuItem
                        onClick={() => handleToggleStatus(broker)}
                        className="text-amber-600 focus:bg-amber-500/10 focus:text-amber-600 dark:text-amber-400 dark:focus:text-amber-400 [&_svg]:text-amber-600 dark:[&_svg]:text-amber-400"
                      >
                        <Snowflake className="mr-2 h-4 w-4" /> Freeze account
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onClick={() => handleToggleStatus(broker)}>
                        <CheckCircle2 className="mr-2 h-4 w-4" /> Approve
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => { setActionError(null); setDeleteTarget(broker); }}
                      variant="destructive"
                    >
                      <Trash2 className="mr-2 h-4 w-4" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busyId, router]
  );

  return (
    <div className="space-y-6">
      <BrokerTabs />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Brokers</h1>
          <p className="text-sm text-muted-foreground">{total} brokers registered in the platform.</p>
        </div>
        {canManage && (
          <Link href="/dashboard/brokers/new">
            <Button className="shrink-0">
              <Plus className="h-4 w-4" /> Register broker
            </Button>
          </Link>
        )}
      </div>

      {/* Stat tiles — click to filter the table below */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="Total brokers"
          value={stats.total}
          icon={Users}
          tone="neutral"
          active={status === 'all' && !flagged}
          onClick={() => updateParams({ status: 'all', flagged: null })}
        />
        <StatTile
          label="Active"
          value={stats.active}
          icon={CheckCircle2}
          tone="emerald"
          active={status === 'active' && !flagged}
          onClick={() => updateParams({ status: 'active', flagged: null })}
        />
        <StatTile
          label="Premium tier"
          value={stats.premium}
          icon={Star}
          tone="amber"
          active={tier === 'premium'}
          onClick={() => updateParams({ status: 'all', tier: 'premium', flagged: null })}
        />
        <StatTile
          label="Compliance flagged"
          value={stats.flagged}
          icon={AlertTriangle}
          tone="red"
          active={flagged}
          onClick={() => updateParams({ status: 'all', flagged: 'true' })}
        />
      </div>

      {actionError && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{actionError}</p>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by name or phone…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={status}
            onValueChange={(v: string | null) => v && updateParams({ status: v === 'active' ? null : v })}
          >
            <SelectTrigger className="h-9 w-[130px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Frozen</SelectItem>
              <SelectItem value="all">All statuses</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={tier || 'any'}
            onValueChange={(v: string | null) => v && updateParams({ tier: v === 'any' ? null : v })}
          >
            <SelectTrigger className="h-9 w-[140px]">
              <SelectValue placeholder="Tier" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any tier</SelectItem>
              <SelectItem value="standard">Standard</SelectItem>
              <SelectItem value="verified">Verified</SelectItem>
              <SelectItem value="premium">Premium</SelectItem>
            </SelectContent>
          </Select>
          {(actorRole === 'super_admin' || actorRole === 'city_admin') && (
            <Select
              value={subCityId || 'any'}
              onValueChange={(v: string | null) => v && updateParams({ sub_city_id: v === 'any' ? null : v })}
            >
              <SelectTrigger className="h-9 w-[180px]">
                <SelectValue placeholder="All sub-cities" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">All sub-cities</SelectItem>
                {subCities.map(sc => (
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
        data={initialBrokers}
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
              <p className="text-sm font-medium text-foreground">No matching brokers</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">
                Clear filters
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <Shield className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No brokers yet</p>
              <p className="text-xs text-muted-foreground">Register the first broker to get started.</p>
              {canManage && (
                <Link href="/dashboard/brokers/new">
                  <Button size="sm" className="mt-1">
                    <Plus className="h-4 w-4" /> Register broker
                  </Button>
                </Link>
              )}
            </div>
          )
        }
      />

      {/* Delete confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(v) => { if (!v && !deleting) { setDeleteTarget(null); setActionError(null); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-4 w-4" /> Delete broker
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{' '}
              <span className="font-medium text-foreground">{deleteTarget?.full_name}</span>? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
            If this broker has any closed deals, their record is <span className="font-medium">archived</span> (kept for
            financial history) instead of permanently removed. Otherwise the account is fully deleted and demoted to a
            regular user.
          </div>

          {actionError && (
            <p className="flex items-start gap-2 text-sm text-destructive">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> {actionError}
            </p>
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
              Delete broker
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
