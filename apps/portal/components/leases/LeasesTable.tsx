'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Clock, CalendarDays, FileText, ArrowRight } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  upcoming: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  notified: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  lapsed: 'bg-red-500/10 text-red-400 border-red-500/20',
  renewed: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
};

export function LeasesTable({ leases }: { leases: any[] }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState('');

  const updateFilter = (value: string | null) => {
    setStatusFilter(value ?? '');
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set('status', value);
    else params.delete('status');
    router.push(`/dashboard/lease-contracts?${params.toString()}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Lease Contracts</h1>
          <p className="text-sm text-zinc-400">Manage active leases, track renewals, and view history.</p>
        </div>
        <div className="flex items-center gap-3">
          <Select value={statusFilter} onValueChange={(val: any) => updateFilter(val)}>
            <SelectTrigger className="w-48 bg-zinc-900 border-zinc-800 text-zinc-100">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
              <SelectItem value="__all__">All Leases</SelectItem>
              <SelectItem value="upcoming">Upcoming</SelectItem>
              <SelectItem value="notified">Action Needed (Notified)</SelectItem>
              <SelectItem value="lapsed">Lapsed</SelectItem>
              <SelectItem value="renewed">Renewed (Archived)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 pl-6">Listing</TableHead>
                <TableHead className="text-zinc-400">Lease Start</TableHead>
                <TableHead className="text-zinc-400">Lease End</TableHead>
                <TableHead className="text-zinc-400">Renewal Due</TableHead>
                <TableHead className="text-zinc-400">Status</TableHead>
                <TableHead className="text-zinc-400 text-right pr-6">Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leases.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={6} className="text-center py-12 text-zinc-500">
                    No lease contracts found.
                  </TableCell>
                </TableRow>
              ) : (
                leases.map((lease) => {
                  return (
                    <TableRow key={lease.id} className="border-zinc-800 hover:bg-zinc-800/40 group">
                      <TableCell className="pl-6">
                        <div className="text-sm font-medium text-zinc-200">{lease.listing.title}</div>
                        <div className="text-xs text-zinc-500">{lease.listing.sub_city.name}</div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm text-zinc-300">
                          <CalendarDays className="h-4 w-4 text-zinc-500" />
                          {new Date(lease.lease_start).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm text-zinc-300">
                          <CalendarDays className="h-4 w-4 text-zinc-500" />
                          {new Date(lease.lease_end).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm text-zinc-300">
                          <Clock className="h-4 w-4 text-zinc-500" />
                          {new Date(lease.renewal_due_at).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_COLORS[lease.renewal_status] || 'bg-zinc-800 text-zinc-400'}`}>
                          {lease.renewal_status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <Link href={`/dashboard/lease-contracts/${lease.id}`}>
                          <span className="inline-flex items-center justify-center h-8 w-8 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-indigo-400 transition-colors">
                            <ArrowRight className="h-4 w-4" />
                          </span>
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
