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
  no_action: 'bg-muted text-muted-foreground',
  payout_released: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  payout_rejected: 'bg-red-500/10 text-red-400 border-red-500/20',
};

const SUBJECT_LABEL: Record<string, string> = { showing: 'Showing bypass', deal: 'Deal', payout: 'Payout' };

export function DisputesTable({ disputes }: { disputes: any[] }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState('');

  const updateFilter = (value: string | null) => {
    setStatusFilter(value ?? '');
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set('status', value);
    else params.delete('status');
    router.push(`/admin/disputes?${params.toString()}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <ShieldAlert className="h-6 w-6 text-amber-500" /> Dispute Management
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Disputes about showings, deals and payouts; review frozen funds and record the outcome.</p>
        </div>
        <div className="flex items-center gap-3">
          <Select value={statusFilter} onValueChange={(val: any) => updateFilter(val)}>
            <SelectTrigger className="w-56 bg-card border-border text-foreground">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              <SelectItem value="__all__">All Disputes</SelectItem>
              <SelectItem value="pending">Pending Resolution</SelectItem>
              <SelectItem value="refunded_to_tenant">Refunded to Tenant</SelectItem>
              <SelectItem value="released_to_platform">Released to Platform</SelectItem>
              <SelectItem value="split">Split</SelectItem>
              <SelectItem value="no_action">No action (deal)</SelectItem>
              <SelectItem value="payout_released">Payout released</SelectItem>
              <SelectItem value="payout_rejected">Payout rejected</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">About</TableHead>
                <TableHead className="text-muted-foreground">Type</TableHead>
                <TableHead className="text-muted-foreground">Frozen Amount</TableHead>
                <TableHead className="text-muted-foreground">Date Logged</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Resolve</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {disputes.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">
                    No disputes found.
                  </TableCell>
                </TableRow>
              ) : (
                disputes.map((dispute) => {
                  return (
                    <TableRow key={dispute.id} className="border-border hover:bg-muted/40 group">
                      <TableCell className="pl-6">
                        <div className="text-sm font-medium text-foreground">
                          {dispute.showing_request?.listing.title ?? dispute.subject.label}
                        </div>
                        <Link href={dispute.subject.href} className="text-xs text-indigo-400 hover:underline font-mono">
                          {dispute.subject_id.split('-')[0]}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-muted-foreground">
                          {SUBJECT_LABEL[dispute.subject_type] ?? dispute.subject_type}
                          {dispute.showing_request ? ` · ${dispute.showing_request.customer.full_name}` : ''}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm font-medium text-amber-400">
                          {dispute.frozen_amount == null
                            ? '—'
                            : `${Number(dispute.frozen_amount).toLocaleString('en-US', { minimumFractionDigits: 2 })} ETB`}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <CalendarDays className="h-4 w-4 text-muted-foreground" />
                          {new Date(dispute.created_at).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_COLORS[dispute.status] || 'bg-muted text-muted-foreground'}`}>
                          {dispute.status.replace(/_/g, ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <Link href={`/admin/disputes/${dispute.id}`}>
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
