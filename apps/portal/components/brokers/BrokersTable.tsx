'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { BrokerListItem } from '@kiraylink/api';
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
import { Input } from '@/components/ui/input';
import { Plus, Search, Shield, MapPin, AlertTriangle, Star, CheckCircle2 } from 'lucide-react';

const TIER_COLORS: Record<string, string> = {
  standard: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20',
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
  const [tierFilter, setTierFilter] = useState('');
  const [subCityFilter, setSubCityFilter] = useState('');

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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Brokers</h1>
          <p className="text-sm text-zinc-400">{total} brokers registered in the platform.</p>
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
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or phone..."
            className="pl-9 bg-zinc-900 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500"
          />
        </form>

        <Select value={tierFilter} onValueChange={(v: string | null) => { setTierFilter(v ?? ''); updateFilter('tier', v ?? ''); }}>
          <SelectTrigger className="w-44 bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectValue placeholder="All Tiers" />
          </SelectTrigger>
          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectItem value="__all__" className="focus:bg-zinc-800">All Tiers</SelectItem>
            <SelectItem value="standard" className="focus:bg-zinc-800">Standard</SelectItem>
            <SelectItem value="verified" className="focus:bg-zinc-800">Verified</SelectItem>
            <SelectItem value="premium" className="focus:bg-zinc-800">Premium</SelectItem>
          </SelectContent>
        </Select>

        {(actorRole === 'super_admin' || actorRole === 'city_admin') && (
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
        )}
      </div>

      {/* Table */}
      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 pl-6">Broker</TableHead>
                <TableHead className="text-zinc-400">Location</TableHead>
                <TableHead className="text-zinc-400">Tier</TableHead>
                <TableHead className="text-zinc-400">Rating</TableHead>
                <TableHead className="text-zinc-400">Status</TableHead>
                <TableHead className="text-zinc-400 text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {initialBrokers.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={6} className="text-center py-16 text-zinc-500">
                    <Shield className="h-10 w-10 mx-auto mb-3 opacity-30" />
                    No brokers found matching your criteria.
                  </TableCell>
                </TableRow>
              ) : (
                initialBrokers.map((broker) => (
                  <TableRow key={broker.id} className="border-zinc-800 hover:bg-zinc-800/40">
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-full bg-zinc-800 flex items-center justify-center text-zinc-400 shrink-0">
                          {broker.full_name.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-zinc-200 flex items-center gap-2">
                            {broker.full_name}
                            {broker.compliance_flag && (
                              <span title="Compliance Flag Active">
                                <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-zinc-500 font-mono">{broker.phone_number}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-zinc-400">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                        {broker.primary_sub_city.name}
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
                        <span className="text-sm font-medium text-zinc-200">{broker.performance_rating}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <div className={`h-2 w-2 rounded-full ${broker.is_active ? 'bg-emerald-500' : 'bg-red-500'}`} />
                        <span className="text-sm text-zinc-400">{broker.is_active ? 'Active' : 'Inactive'}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <Link href={`/dashboard/brokers/${broker.id}`}>
                        <Button variant="ghost" size="sm" className="text-zinc-400 hover:text-indigo-400">
                          Manage
                        </Button>
                      </Link>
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
