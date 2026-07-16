'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { BrokerListItem } from '@Gezalink/api';
import { deleteBroker, toggleBrokerStatus } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table, TableBody, TableCell, TableHead,
  TableHeader, TableRow,
} from '@/components/ui/table';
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
import { Input } from '@/components/ui/input';
import {
  Plus, Search, Shield, MapPin, AlertTriangle, Star, CheckCircle2, Building2,
  MoreHorizontal, Pencil, Trash2, Snowflake, Loader2, XCircle,
} from 'lucide-react';
import { BrokerTabs } from './BrokerTabs';

const TIER_COLORS: Record<string, string> = {
  standard: 'bg-zinc-500/10 text-muted-foreground border-muted-foreground/20',
  verified: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  premium: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
};

interface BrokersTableProps {
  initialBrokers: BrokerListItem[];
  total: number;
  subCities: { id: string; name: string; city: { name: string } }[];
  actorRole: string;
}

export function BrokersTable({ initialBrokers, total, subCities, actorRole }: BrokersTableProps) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [subCityFilter, setSubCityFilter] = useState('');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [, startAction] = useTransition();
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BrokerListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set(key, value);
    else params.delete(key);
    router.push(`/dashboard/brokers?${params.toString()}`);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    updateFilter('search', search);
  };

  const handleToggleStatus = (broker: BrokerListItem) => {
    setActionError(null);
    setBusyId(broker.id);
    startAction(async () => {
      const res = await toggleBrokerStatus(broker.id, !broker.is_active);
      setBusyId(null);
      if (res.error) {
        setActionError(typeof res.error === 'string' ? res.error : res.error.message);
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
        setActionError(res.error.message);
      } else {
        setDeleteTarget(null);
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-6">
      <BrokerTabs />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Brokers</h1>
          <p className="text-sm text-muted-foreground">{total} brokers registered in the platform.</p>
        </div>
        {(actorRole === 'subcity_admin' || actorRole === 'city_admin' || actorRole === 'super_admin') && (
          <Link href="/dashboard/brokers/new">
            <Button className="bg-indigo-600 hover:bg-indigo-700 text-white shrink-0">
              <Plus className="mr-2 h-4 w-4" /> Register Broker
            </Button>
          </Link>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <form onSubmit={handleSearch} className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or phone..."
            className="pl-9 bg-card border-border text-foreground focus-visible:ring-indigo-500"
          />
        </form>


        {(actorRole === 'super_admin' || actorRole === 'city_admin') && (
          <Select value={subCityFilter} onValueChange={(v: string | null) => { setSubCityFilter(v ?? ''); updateFilter('sub_city_id', v ?? ''); }}>
            <SelectTrigger className="w-52 bg-card border-border text-foreground">
              <SelectValue placeholder="All Sub-Cities" />
            </SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              <SelectItem value="__all__" className="focus:bg-muted">All Sub-Cities</SelectItem>
              {subCities.map(sc => (
                <SelectItem key={sc.id} value={sc.id} className="focus:bg-muted">
                  {sc.city.name} → {sc.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Error banner */}
      {actionError && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-500">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{actionError}</p>
        </div>
      )}

      {/* Table */}
      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground">Broker</TableHead>
                <TableHead className="text-muted-foreground">Phone</TableHead>
                <TableHead className="text-muted-foreground">Location</TableHead>
                <TableHead className="text-muted-foreground">Properties</TableHead>
                <TableHead className="text-muted-foreground">Tier</TableHead>
                <TableHead className="text-muted-foreground">Rating</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {initialBrokers.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={8} className="text-center py-16 text-muted-foreground">
                    <Shield className="h-10 w-10 mx-auto mb-3 opacity-30" />
                    No brokers found matching your criteria.
                  </TableCell>
                </TableRow>
              ) : (
                initialBrokers.map((broker) => (
                  <TableRow key={broker.id} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground shrink-0">
                          {broker.full_name.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-foreground flex items-center gap-2">
                            {broker.full_name}
                            {broker.compliance_flag && (
                              <span title="Compliance Flag Active">
                                <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground font-mono">{broker.phone_number}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground font-mono">{broker.phone_number}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        {broker.primary_sub_city.name}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 text-sm text-foreground">
                        <Building2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        {broker.listing_count}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`text-xs capitalize ${TIER_COLORS[broker.tier]}`}>
                        {broker.tier}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Star className="h-3.5 w-3.5 text-amber-400 fill-amber-400" />
                        <span className="text-sm font-medium text-foreground">{broker.performance_rating}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <div className={`h-2 w-2 rounded-full ${broker.is_active ? 'bg-emerald-500' : 'bg-red-500'}`} />
                        <span className="text-sm text-muted-foreground">{broker.is_active ? 'Active' : 'Inactive'}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          disabled={busyId === broker.id}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                        >
                          {busyId === broker.id
                            ? <Loader2 className="h-4 w-4 animate-spin" />
                            : <MoreHorizontal className="h-4 w-4" />}
                          <span className="sr-only">Open menu</span>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44 bg-background border-border text-foreground">
                          <DropdownMenuGroup>
                            <DropdownMenuLabel>Actions</DropdownMenuLabel>
                            <DropdownMenuSeparator className="bg-muted" />
                            <DropdownMenuItem
                              onClick={() => router.push(`/dashboard/brokers/${broker.id}`)}
                              className="cursor-pointer focus:bg-muted"
                            >
                              <Pencil className="mr-2 h-4 w-4" /> Edit
                            </DropdownMenuItem>
                            {broker.is_active ? (
                              <DropdownMenuItem
                                onClick={() => handleToggleStatus(broker)}
                                className="cursor-pointer text-amber-500 focus:bg-amber-500/10 focus:text-amber-400"
                              >
                                <Snowflake className="mr-2 h-4 w-4" /> Freeze account
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onClick={() => handleToggleStatus(broker)}
                                className="cursor-pointer text-emerald-500 focus:bg-emerald-500/10 focus:text-emerald-400"
                              >
                                <CheckCircle2 className="mr-2 h-4 w-4" /> Approve
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator className="bg-muted" />
                            <DropdownMenuItem
                              onClick={() => { setActionError(null); setDeleteTarget(broker); }}
                              className="cursor-pointer text-red-500 focus:bg-red-500/10 focus:text-red-400"
                            >
                              <Trash2 className="mr-2 h-4 w-4" /> Delete
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Delete confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(v) => { if (!v && !deleting) { setDeleteTarget(null); setActionError(null); } }}>
        <DialogContent className="max-w-md bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-500">
              <Trash2 className="h-4 w-4" /> Delete Broker
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Are you sure you want to delete{' '}
              <span className="font-medium text-foreground">{deleteTarget?.full_name}</span>? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-500">
            If this broker has any closed deals, their record is <span className="font-medium">archived</span> (kept for
            financial history) instead of permanently removed. Otherwise the account is fully deleted and demoted to a
            regular user.
          </div>

          {actionError && (
            <p className="flex items-start gap-2 text-sm text-red-500">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> {actionError}
            </p>
          )}

          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => { setDeleteTarget(null); setActionError(null); }}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Delete Broker
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
