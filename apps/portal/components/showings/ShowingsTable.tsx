'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowRight, MapPin, User, CalendarDays, CheckCircle, ShieldAlert, AlertCircle } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  requested: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  dispatched: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  confirmed: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  completed: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
  cancelled: 'bg-zinc-500/10 text-muted-foreground border-muted-foreground/20',
  bypassed: 'bg-red-500/10 text-red-400 border-red-500/20',
};

export function ShowingsTable({ showings }: { showings: any[] }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState('');

  const updateFilter = (value: string | null) => {
    setStatusFilter(value ?? '');
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set('status', value);
    else params.delete('status');
    router.push(`/dashboard/showings?${params.toString()}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Showing Requests</h1>
          <p className="text-sm text-muted-foreground">Manage viewing appointments and track pipeline statuses.</p>
        </div>
        <Select value={statusFilter} onValueChange={updateFilter}>
          <SelectTrigger className="w-48 bg-card border-border text-foreground">
            <SelectValue placeholder="Filter by status" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border text-foreground">
            <SelectItem value="__all__">All Showings</SelectItem>
            <SelectItem value="requested">Requested</SelectItem>
            <SelectItem value="dispatched">Dispatched</SelectItem>
            <SelectItem value="confirmed">Confirmed</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="bypassed">Bypassed</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Client</TableHead>
                <TableHead className="text-muted-foreground">Listing</TableHead>
                <TableHead className="text-muted-foreground">Scheduled At</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">Flags</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {showings.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">
                    No showings found.
                  </TableCell>
                </TableRow>
              ) : (
                showings.map((showing) => {
                  const isStale = showing.status === 'dispatched' && 
                    showing.last_client_interaction_at && 
                    new Date(showing.last_client_interaction_at).getTime() < Date.now() - 48 * 60 * 60 * 1000;

                  return (
                    <TableRow key={showing.id} className="border-border hover:bg-muted/40 group">
                      <TableCell className="pl-6">
                        <div className="flex items-center gap-2">
                          <User className="h-4 w-4 text-muted-foreground" />
                          <span className="text-sm font-medium text-foreground">{showing.client.full_name}</span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">{new Date(showing.created_at).toLocaleDateString()}</p>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {showing.listing.title}
                        <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                          <MapPin className="h-3 w-3" /> {showing.listing.sub_city.name}
                        </p>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {showing.scheduled_at ? (
                          <div className="flex items-center gap-1.5">
                            <CalendarDays className="h-4 w-4" />
                            {new Date(showing.scheduled_at).toLocaleDateString()}
                          </div>
                        ) : (
                          <span className="text-muted-foreground/70 italic">Not scheduled</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_COLORS[showing.status]}`}>
                          {showing.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {showing.is_suspicious_bypass && (
                            <span title="Suspicious Bypass Flagged">
                              <ShieldAlert className="h-4 w-4 text-red-500" />
                            </span>
                          )}
                          {isStale && (
                            <span title="Stale: No interaction in 48h">
                              <AlertCircle className="h-4 w-4 text-amber-500" />
                            </span>
                          )}
                          {!showing.is_suspicious_bypass && !isStale && (
                            <span className="text-muted-foreground/70 text-xs">—</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <Link href={`/dashboard/showings/${showing.id}`}>
                          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground hover:bg-muted">
                            Manage <ArrowRight className="h-4 w-4 ml-2" />
                          </Button>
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
