'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { createBrowserClient } from '@supabase/ssr';
import { getLeadDetail } from '@Gezalink/api';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowRight, Clock, MapPin, User, AlertTriangle, PhoneCall } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  new: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  unlocked: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  contacted: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  converted: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
  archived: 'bg-zinc-500/10 text-muted-foreground border-muted-foreground/20',
};

function formatTimeRemaining(dueAt: string) {
  const diff = new Date(dueAt).getTime() - Date.now();
  if (diff < 0) return 'Breached';
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  return `${hours}h ${mins}m`;
}

export function LeadsTable({ initialLeads, adminProfileId }: { initialLeads: any[]; adminProfileId: string }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState('');
  const [leads, setLeads] = useState(initialLeads);

  // Keep local state in sync with server state changes (e.g. status filter)
  React.useEffect(() => {
    setLeads(initialLeads);
  }, [initialLeads]);

  React.useEffect(() => {
    const supabase = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );

    const channel = supabase.channel('subcity_leads')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'leads',
          filter: `assigned_subcity_admin_id=eq.${adminProfileId}`
        },
        async (payload) => {
          const { data: fullLead } = await getLeadDetail(payload.new.id);
          if (fullLead) {
            setLeads((prev) => [fullLead, ...prev]);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'leads',
          filter: `assigned_subcity_admin_id=eq.${adminProfileId}`
        },
        async (payload) => {
          const { data: fullLead } = await getLeadDetail(payload.new.id);
          if (fullLead) {
            setLeads((prev) => prev.map(l => l.id === payload.new.id ? fullLead : l));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [adminProfileId]);

  const updateFilter = (value: string | null) => {
    setStatusFilter(value ?? '');
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set('status', value);
    else params.delete('status');
    router.push(`/dashboard/leads?${params.toString()}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Leads</h1>
          <p className="text-sm text-muted-foreground">Manage incoming tenant leads and enforce SLA.</p>
        </div>
        <Select value={statusFilter} onValueChange={updateFilter}>
          <SelectTrigger className="w-48 bg-card border-border text-foreground">
            <SelectValue placeholder="Filter by status" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border text-foreground">
            <SelectItem value="__all__">All Leads</SelectItem>
            <SelectItem value="new">New</SelectItem>
            <SelectItem value="unlocked">Unlocked</SelectItem>
            <SelectItem value="contacted">Contacted</SelectItem>
            <SelectItem value="converted">Converted</SelectItem>
            <SelectItem value="archived">Archived</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Prospect</TableHead>
                <TableHead className="text-muted-foreground">Listing</TableHead>
                <TableHead className="text-muted-foreground">Sub-City</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">SLA Timer</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leads.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">
                    No leads found.
                  </TableCell>
                </TableRow>
              ) : (
                leads.map((lead) => {
                  const diff = new Date(lead.sla_due_at).getTime() - Date.now();
                  const isBreached = lead.sla_breached || diff < 0;
                  const isCritical = diff > 0 && diff < 30 * 60 * 1000; // < 30 mins

                  return (
                    <TableRow key={lead.id} className="border-border hover:bg-muted/40 group">
                      <TableCell className="pl-6">
                        <div className="flex items-center gap-2">
                          <User className="h-4 w-4 text-muted-foreground" />
                          <span className="text-sm font-medium text-foreground">{lead.prospect_name}</span>
                          {lead.allow_direct_call && (
                            <Badge variant="outline" className="bg-rose-500/10 text-rose-400 border-rose-500/20 text-[10px] px-1.5 py-0 uppercase">
                              Call Now
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">{new Date(lead.created_at).toLocaleDateString()}</p>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {lead.listing.title}
                        <p className="text-xs text-muted-foreground mt-0.5">{lead.listing.price} ETB</p>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        <div className="flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5" />
                          {lead.listing.sub_city.name}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_COLORS[lead.status]}`}>
                          {lead.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Clock className={`h-4 w-4 ${isBreached ? 'text-red-500' : isCritical ? 'text-amber-500' : 'text-emerald-500'}`} />
                          <span className={`text-sm font-medium ${isBreached ? 'text-red-400' : isCritical ? 'text-amber-400' : 'text-emerald-400'}`}>
                            {isBreached ? 'Breached' : formatTimeRemaining(lead.sla_due_at)}
                          </span>
                          {lead.escalated_at && (
                            <span title="Escalated to City Admin">
                              <AlertTriangle className="h-4 w-4 text-red-500 ml-1" />
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <Link href={`/dashboard/leads/${lead.id}`}>
                          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground hover:bg-muted">
                            View <ArrowRight className="h-4 w-4 ml-2" />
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
