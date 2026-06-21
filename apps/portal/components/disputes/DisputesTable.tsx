'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowRight, CalendarDays, ShieldAlert } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20 animate-pulse',
  refunded_to_tenant: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  released_to_platform: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  split: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
};

export function DisputesTable({ disputes }: { disputes: any[] }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState('');

  const updateFilter = (value: string | null) => {
    setStatusFilter(value ?? '');
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set('status', value);
    else params.delete('status');
    router.push(`/dashboard/disputes?${params.toString()}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100 flex items-center gap-2">
            <ShieldAlert className="h-6 w-6 text-amber-500" /> Dispute Management
          </h1>
          <p className="text-sm text-zinc-400 mt-1">Review frozen funds and manage bypass resolutions.</p>
        </div>
        <div className="flex items-center gap-3">
          <Select value={statusFilter} onValueChange={(val: any) => updateFilter(val)}>
            <SelectTrigger className="w-56 bg-zinc-900 border-zinc-800 text-zinc-100">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
              <SelectItem value="__all__">All Disputes</SelectItem>
              <SelectItem value="pending">Pending Resolution</SelectItem>
              <SelectItem value="refunded_to_tenant">Refunded to Tenant</SelectItem>
              <SelectItem value="released_to_platform">Released to Platform</SelectItem>
              <SelectItem value="split">Split</SelectItem>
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
                <TableHead className="text-zinc-400">Tenant</TableHead>
                <TableHead className="text-zinc-400">Frozen Amount</TableHead>
                <TableHead className="text-zinc-400">Date Logged</TableHead>
                <TableHead className="text-zinc-400">Status</TableHead>
                <TableHead className="text-zinc-400 text-right pr-6">Resolve</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {disputes.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={6} className="text-center py-12 text-zinc-500">
                    No disputes found.
                  </TableCell>
                </TableRow>
              ) : (
                disputes.map((dispute) => {
                  return (
                    <TableRow key={dispute.id} className="border-zinc-800 hover:bg-zinc-800/40 group">
                      <TableCell className="pl-6">
                        <div className="text-sm font-medium text-zinc-200">
                          {dispute.showing_request.listing.title}
                        </div>
                        <Link href={`/dashboard/showings/${dispute.showing_request_id}`} className="text-xs text-indigo-400 hover:underline font-mono">
                          {dispute.showing_request_id.split('-')[0]}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-zinc-300">
                          {dispute.showing_request.client.full_name}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm font-medium text-amber-400">
                          {Number(dispute.frozen_amount).toLocaleString('en-US', { minimumFractionDigits: 2 })} ETB
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm text-zinc-400">
                          <CalendarDays className="h-4 w-4 text-zinc-500" />
                          {new Date(dispute.created_at).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_COLORS[dispute.status] || 'bg-zinc-800 text-zinc-400'}`}>
                          {dispute.status.replace(/_/g, ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <Link href={`/dashboard/disputes/${dispute.id}`}>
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
