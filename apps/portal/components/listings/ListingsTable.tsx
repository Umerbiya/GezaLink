'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { approveListing, rejectListing, renewListing, boostListing, closeListing, deleteListing, type ListingListItem } from '@Gezalink/api';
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Plus, Edit2, ExternalLink, Building2, MapPin, TrendingUp, TrendingDown, MoreHorizontal, CheckCircle, XCircle, RefreshCw, Zap, XOctagon, Image as ImageIcon, ShieldCheck, Trash2, ClipboardCheck } from 'lucide-react';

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

function formatETB(price: string) {
  return new Intl.NumberFormat('en-ET', { style: 'currency', currency: 'ETB', maximumFractionDigits: 0 }).format(Number(price));
}

interface ListingsTableProps {
  initialListings: ListingListItem[];
  total: number;
  subCities: { id: string; name: string; city: { name: string } }[];
}

export function ListingsTable({ initialListings, total, subCities, actorRole }: ListingsTableProps & { actorRole: string }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState('');
  const [subCityFilter, setSubCityFilter] = useState('');
  const [isPending, startTransition] = React.useTransition();

  const handleAction = (actionId: string, fn: (id: string) => Promise<any>) => {
    startTransition(async () => {
      const res = await fn(actionId);
      if (res?.error) {
        if (res.error?.code === 'OWNERSHIP_NOT_VERIFIED') {
          alert('Cannot activate Tier 2 listing: Ownership document must be verified first.');
        } else if (res.error?.code === 'IDENTITY_NOT_VERIFIED') {
          alert('Cannot activate Tier 2 listing: Owner identity must be verified first.');
        } else {
          alert(res.error.message ?? 'Something went wrong.');
        }
      } else {
        // Server actions revalidate their cache, but this table renders a static
        // server prop — refresh so the mutation is reflected without a manual reload.
        router.refresh();
      }
    });
  };

  const handleReject = (actionId: string) => {
    const reason = window.prompt("Reason for rejection:");
    if (reason) {
      handleAction(actionId, (id) => rejectListing(id, reason));
    }
  };

  const handleDelete = (listing: ListingListItem) => {
    if (!window.confirm(`Delete "${listing.title}"? This removes it from all listing views. This cannot be undone.`)) return;
    handleAction(listing.id, deleteListing);
  };

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set(key, value);
    else params.delete(key);
    router.push(`/dashboard/listings?${params.toString()}`);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Listings</h1>
          <p className="text-sm text-zinc-400">{total} listings · manage drafts, submissions, and active properties.</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {['super_admin', 'city_admin', 'subcity_admin'].includes(actorRole) && (
            <Link href="/dashboard/listings/approvals">
              <Button variant="outline" className="border-amber-600/40 text-amber-300 hover:bg-amber-500/10 hover:text-amber-200">
                <ClipboardCheck className="mr-2 h-4 w-4" /> Approval Queue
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

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <Select value={statusFilter} onValueChange={(v: string | null) => { setStatusFilter(v ?? ''); updateFilter('status', v ?? ''); }}>
          <SelectTrigger className="w-44 bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectItem value="__all__" className="focus:bg-zinc-800">All Statuses</SelectItem>
            {['draft', 'pending_verification', 'active', 'expired', 'closed'].map(s => (
              <SelectItem key={s} value={s} className="focus:bg-zinc-800 capitalize">{s.replace('_', ' ')}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={subCityFilter} onValueChange={(v: string | null) => { setSubCityFilter(v ?? ''); updateFilter('sub_city_id', v ?? ''); }}>
          <SelectTrigger className="w-52 bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectValue placeholder="All Sub-Cities" />
          </SelectTrigger>
          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectItem value="__all__" className="focus:bg-zinc-800">All Sub-Cities</SelectItem>
            {subCities.map(sc => (
              <SelectItem key={sc.id} value={sc.id} className="focus:bg-zinc-800">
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
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 pl-6">Listing</TableHead>
                <TableHead className="text-zinc-400">Price</TableHead>
                <TableHead className="text-zinc-400">Location</TableHead>
                <TableHead className="text-zinc-400">Status</TableHead>
                <TableHead className="text-zinc-400">Tier</TableHead>
                <TableHead className="text-zinc-400">Source</TableHead>
                <TableHead className="text-zinc-400 text-right pr-6">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {initialListings.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={7} className="text-center py-16 text-zinc-500">
                    <Building2 className="h-10 w-10 mx-auto mb-3 opacity-30" />
                    No listings found. Create your first listing.
                  </TableCell>
                </TableRow>
              ) : (
                initialListings.map((listing) => (
                  <TableRow key={listing.id} className="border-zinc-800 hover:bg-zinc-800/40 group">
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-lg bg-zinc-800 flex items-center justify-center text-indigo-400 shrink-0">
                          <Building2 className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-sm font-medium text-zinc-200 line-clamp-1 flex items-center gap-2">
                            {listing.title}
                            {listing.is_boosted && <span title="Boosted Listing"><TrendingUp className="h-3.5 w-3.5 text-amber-400" /></span>}
                            {listing.is_demoted && <span title="Demoted Listing"><TrendingDown className="h-3.5 w-3.5 text-red-400" /></span>}
                          </p>
                          <p className="text-xs text-zinc-500 capitalize">{listing.property_type} · {listing.purpose}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm font-medium text-zinc-200">
                      {formatETB(listing.price)}
                    </TableCell>
                    <TableCell className="text-sm text-zinc-400">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                        {listing.sub_city.city.name} / {listing.sub_city.name}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`text-xs capitalize ${STATUS_COLORS[listing.status]}`}>
                        {listing.status.replace('_', ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`text-xs ${TIER_COLORS[listing.listing_tier]}`}>
                        {listing.listing_tier === 'tier_1_free' ? 'Free' : 'Premium'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-zinc-500">
                      {SOURCE_LABELS[listing.listing_source] ?? listing.listing_source}
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Link href={`/dashboard/listings/${listing.id}/verify`}>
                          <Button variant="ghost" size="icon" title="Ownership Verification" className="h-8 w-8 text-zinc-400 hover:text-indigo-400 hover:bg-indigo-400/10">
                            <ShieldCheck className="h-4 w-4" />
                          </Button>
                        </Link>
                        <Link href={`/dashboard/listings/${listing.id}/media`}>
                          <Button variant="ghost" size="icon" title="Manage Media" className="h-8 w-8 text-zinc-400 hover:text-indigo-400 hover:bg-indigo-400/10">
                            <ImageIcon className="h-4 w-4" />
                          </Button>
                        </Link>
                        <Link href={`/dashboard/listings/${listing.id}/edit`}>
                          <Button variant="ghost" size="icon" title="Edit Listing" className="h-8 w-8 text-zinc-400 hover:text-indigo-400 hover:bg-indigo-400/10">
                            <Edit2 className="h-4 w-4" />
                          </Button>
                        </Link>
                        <DropdownMenu>
                          <DropdownMenuTrigger className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-zinc-800 text-zinc-400 focus:outline-none">
                            <span className="sr-only">Open menu</span>
                            <MoreHorizontal className="h-4 w-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-zinc-950 border-zinc-800 text-zinc-100">
                            <DropdownMenuLabel>Actions</DropdownMenuLabel>
                            <DropdownMenuSeparator className="bg-zinc-800" />

                            {listing.status === 'pending_verification' && ['super_admin', 'city_admin', 'subcity_admin'].includes(actorRole) && (
                              <>
                                <DropdownMenuItem onClick={() => handleAction(listing.id, approveListing)} className="focus:bg-emerald-500/20 focus:text-emerald-400 cursor-pointer">
                                  <CheckCircle className="mr-2 h-4 w-4" /> Approve Listing
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleReject(listing.id)} className="focus:bg-red-500/20 focus:text-red-400 cursor-pointer">
                                  <XCircle className="mr-2 h-4 w-4" /> Reject Listing
                                </DropdownMenuItem>
                              </>
                            )}

                            {listing.status === 'active' && (
                              <>
                                <DropdownMenuItem onClick={() => handleAction(listing.id, renewListing)} className="focus:bg-indigo-500/20 focus:text-indigo-400 cursor-pointer">
                                  <RefreshCw className="mr-2 h-4 w-4" /> Renew (30 days)
                                </DropdownMenuItem>
                                {!listing.is_boosted && ['super_admin', 'city_admin', 'subcity_admin'].includes(actorRole) && (
                                  <DropdownMenuItem onClick={() => handleAction(listing.id, boostListing)} className="focus:bg-amber-500/20 focus:text-amber-400 cursor-pointer">
                                    <Zap className="mr-2 h-4 w-4" /> Boost (7 days)
                                  </DropdownMenuItem>
                                )}
                              </>
                            )}

                            {listing.status !== 'closed' && (
                              <>
                                <DropdownMenuSeparator className="bg-zinc-800" />
                                <Link href={`/dashboard/listings/${listing.id}/close`}>
                                  <DropdownMenuItem className="focus:bg-red-500/20 focus:text-red-400 cursor-pointer">
                                    <XOctagon className="mr-2 h-4 w-4" /> Close Deal / Transaction
                                  </DropdownMenuItem>
                                </Link>
                              </>
                            )}

                            {/* Delete is blocked server-side for active / pending listings —
                                only offer it once a listing is safely out of the public view. */}
                            {!['active', 'pending_verification'].includes(listing.status) && (
                              <>
                                <DropdownMenuSeparator className="bg-zinc-800" />
                                <DropdownMenuItem onClick={() => handleDelete(listing)} className="focus:bg-red-500/20 focus:text-red-400 cursor-pointer">
                                  <Trash2 className="mr-2 h-4 w-4" /> Delete Listing
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
