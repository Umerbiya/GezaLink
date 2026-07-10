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
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Lease Contracts</h1>
          <p className="text-sm text-muted-foreground">Manage active leases, track renewals, and view history.</p>
        </div>
        <div className="flex items-center gap-3">
          <Select value={statusFilter} onValueChange={(val: any) => updateFilter(val)}>
            <SelectTrigger className="w-48 bg-card border-border text-foreground">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              <SelectItem value="__all__">All Leases</SelectItem>
              <SelectItem value="upcoming">Upcoming</SelectItem>
              <SelectItem value="notified">Action Needed (Notified)</SelectItem>
              <SelectItem value="lapsed">Lapsed</SelectItem>
              <SelectItem value="renewed">Renewed (Archived)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Listing</TableHead>
                <TableHead className="text-muted-foreground">Lease Start</TableHead>
                <TableHead className="text-muted-foreground">Lease End</TableHead>
                <TableHead className="text-muted-foreground">Renewal Due</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leases.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">
                    No lease contracts found.
                  </TableCell>
                </TableRow>
              ) : (
                leases.map((lease) => {
                  return (
                    <TableRow key={lease.id} className="border-border hover:bg-muted/40 group">
                      <TableCell className="pl-6">
                        <div className="text-sm font-medium text-foreground">{lease.listing.title}</div>
                        <div className="text-xs text-muted-foreground">{lease.listing.sub_city.name}</div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <CalendarDays className="h-4 w-4 text-muted-foreground" />
                          {new Date(lease.lease_start).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <CalendarDays className="h-4 w-4 text-muted-foreground" />
                          {new Date(lease.lease_end).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Clock className="h-4 w-4 text-muted-foreground" />
                          {new Date(lease.renewal_due_at).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_COLORS[lease.renewal_status] || 'bg-muted text-muted-foreground'}`}>
                          {lease.renewal_status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <Link href={`/dashboard/lease-contracts/${lease.id}`}>
                          <span className="inline-flex items-center justify-center h-8 w-8 rounded-md hover:bg-muted text-muted-foreground hover:text-indigo-400 transition-colors">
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
