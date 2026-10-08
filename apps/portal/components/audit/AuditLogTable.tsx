'use client';

import React, { useState, useTransition } from 'react';
import { getAuditLogs } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ROLE_LABELS } from '@/components/users/user-meta';
import { FileCode, Download, CalendarDays, Activity, Loader2, Filter, X } from 'lucide-react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AuditLog = any;

const ALL = '__all__';

const ACTIONS = [
  'status_change', 'admin_override', 'listing_edit', 'payout_edit', 'bypass_flagged',
  'verification_approved', 'verification_rejected', 'lead_generated', 'lead_premium_unlocked',
  'listing_closeout_committed', 'payout_requested', 'payout_settled', 'dispute_initiated',
  'dispute_resolved', 'broker_tier_changed', 'identity_verified', 'contact_attempt_created',
  'contact_attempt_converted', 'lead_qualified', 'availability_verified', 'showing_scheduled',
  'showing_started', 'showing_verified', 'showing_completed', 'deal_closed', 'deal_verified',
  'invoice_generated', 'commission_payment_submitted', 'commission_paid',
];

const ENTITY_TYPES = [
  'listing', 'showing_request', 'transaction', 'profile', 'lead', 'contact_attempt',
  'commission_setting', 'commission_rule', 'system_configuration', 'city', 'sub_city',
  'dispute', 'payout_request', 'invoice',
];

const ROLES = [
  'super_admin', 'city_admin', 'city_finance', 'intake_agent', 'advisor',
  'subcity_admin', 'local_broker', 'tenant',
];

const humanize = (s: string) => s.replace(/_/g, ' ');

// Role enums render as their display label ("Intake Agent"), never the raw value.
const roleLabel = (role: string) => ROLE_LABELS[role] ?? humanize(role);

interface Filters {
  action: string;
  entity_type: string;
  entity_id: string;
  actor_role: string;
  city_id: string;
  date_from: string;
  date_to: string;
}

const EMPTY: Filters = {
  action: ALL, entity_type: ALL, entity_id: '', actor_role: ALL, city_id: ALL, date_from: '', date_to: '',
};

export function AuditLogTable({
  initialLogs,
  initialNextCursor,
  cities = [],
  isSuperAdmin = false,
}: {
  initialLogs: AuditLog[];
  initialNextCursor: string | null;
  cities?: { id: string; name: string }[];
  isSuperAdmin?: boolean;
}) {
  const [logs, setLogs] = useState<AuditLog[]>(initialLogs);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const toApiFilters = (cursor?: string) => ({
    action: filters.action,
    entity_type: filters.entity_type,
    entity_id: filters.entity_id.trim() || undefined,
    actor_role: filters.actor_role,
    city_id: filters.city_id === ALL ? undefined : filters.city_id,
    date_from: filters.date_from || undefined,
    date_to: filters.date_to || undefined,
    cursor,
  });

  const apply = () => {
    setError(null);
    startTransition(async () => {
      const res = await getAuditLogs(toApiFilters());
      if (res.error) { setError(res.error.message); return; }
      setLogs(res.data ?? []);
      setNextCursor(res.nextCursor);
      setExpandedId(null);
    });
  };

  const reset = () => {
    setFilters(EMPTY);
    setError(null);
    startTransition(async () => {
      const res = await getAuditLogs({ pageSize: 50 });
      if (res.error) { setError(res.error.message); return; }
      setLogs(res.data ?? []);
      setNextCursor(res.nextCursor);
    });
  };

  const loadMore = () => {
    if (!nextCursor) return;
    startTransition(async () => {
      const res = await getAuditLogs(toApiFilters(nextCursor));
      if (res.error) { setError(res.error.message); return; }
      setLogs((prev) => [...prev, ...(res.data ?? [])]);
      setNextCursor(res.nextCursor);
    });
  };

  const handleExport = () => {
    const headers = ['Timestamp', 'Action', 'Entity Type', 'Entity ID', 'Actor Name', 'Actor Role', 'Note'];
    const rows = logs.map((l) => [
      new Date(l.created_at).toISOString(),
      l.action,
      l.entity_type,
      l.entity_id,
      l.actor?.full_name || 'System',
      l.actor?.role || 'System',
      `"${(l.note || '').replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Gezalink_audit_log_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const setField = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Activity className="h-6 w-6 text-indigo-500" /> Audit Log Explorer
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Immutable ledger of all state-changing operational events.</p>
        </div>
        <button onClick={handleExport} className="inline-flex items-center justify-center rounded-md text-sm font-medium h-10 px-4 py-2 bg-muted hover:bg-muted-foreground/20 text-foreground transition-colors">
          <Download className="h-4 w-4 mr-2" /> Export CSV
        </button>
      </div>

      {/* Filters */}
      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <FilterSelect label="Action" value={filters.action} onChange={(v) => setField('action', v)} options={ACTIONS} />
            <FilterSelect label="Entity type" value={filters.entity_type} onChange={(v) => setField('entity_type', v)} options={ENTITY_TYPES} />
            <FilterSelect label="Actor role" value={filters.actor_role} onChange={(v) => setField('actor_role', v)} options={ROLES} labelFor={roleLabel} />
            {isSuperAdmin && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">City</label>
                <Select value={filters.city_id} onValueChange={(v) => setField('city_id', v ?? ALL)}>
                  <SelectTrigger className="bg-background border-border"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All cities</SelectItem>
                    {cities.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Entity ID</label>
              <Input value={filters.entity_id} onChange={(e) => setField('entity_id', e.target.value)} placeholder="exact id" className="bg-background border-border" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">From</label>
              <Input type="date" value={filters.date_from} onChange={(e) => setField('date_from', e.target.value)} className="bg-background border-border" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">To</label>
              <Input type="date" value={filters.date_to} onChange={(e) => setField('date_to', e.target.value)} className="bg-background border-border" />
            </div>
            <div className="flex items-end gap-2">
              <Button onClick={apply} disabled={pending} className="bg-indigo-600 hover:bg-indigo-700 text-white flex-1">
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Filter className="h-4 w-4 mr-1" /> Apply</>}
              </Button>
              <Button variant="ghost" onClick={reset} disabled={pending} className="text-muted-foreground">
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
          {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        </CardContent>
      </Card>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Timestamp</TableHead>
                <TableHead className="text-muted-foreground">Actor</TableHead>
                <TableHead className="text-muted-foreground">Action</TableHead>
                <TableHead className="text-muted-foreground">Entity</TableHead>
                <TableHead className="text-muted-foreground">Entity ID</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Diff</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logs.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">No audit records found.</TableCell>
                </TableRow>
              ) : (
                logs.map((log) => (
                  <React.Fragment key={log.id}>
                    <TableRow className="border-border hover:bg-muted/40 group cursor-pointer" onClick={() => setExpandedId(expandedId === log.id ? null : log.id)}>
                      <TableCell className="pl-6">
                        <div className="flex items-center gap-2 text-sm text-muted-foreground whitespace-nowrap">
                          <CalendarDays className="h-4 w-4 text-muted-foreground" />
                          {new Date(log.created_at).toLocaleString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm font-medium text-foreground">{log.actor?.full_name || 'System'}</div>
                        <div className="text-xs text-muted-foreground">{log.actor?.role ? roleLabel(log.actor.role) : 'Internal'}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="bg-muted text-muted-foreground border-border capitalize whitespace-nowrap">
                          {humanize(log.action)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-muted-foreground font-medium capitalize whitespace-nowrap">{humanize(log.entity_type)}</span>
                      </TableCell>
                      <TableCell>
                        <span className="text-xs font-mono text-indigo-400">{String(log.entity_id).split('-')[0]}</span>
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <button className="text-muted-foreground hover:text-indigo-400 p-1 transition-colors">
                          <FileCode className="h-4 w-4" />
                        </button>
                      </TableCell>
                    </TableRow>
                    {expandedId === log.id && (
                      <TableRow className="border-border bg-muted/20">
                        <TableCell colSpan={6} className="p-0 border-b border-border">
                          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                            {log.note && (
                              <div className="col-span-full mb-2">
                                <div className="text-xs font-medium text-muted-foreground mb-1">Auditor Note</div>
                                <div className="text-sm text-muted-foreground italic border-l-2 border-indigo-500/30 pl-3">{log.note}</div>
                              </div>
                            )}
                            <div>
                              <div className="text-xs font-medium text-red-400 mb-2">Old Value</div>
                              <pre className="bg-background border border-border rounded p-3 text-xs font-mono text-muted-foreground overflow-x-auto">
                                {log.old_value ? JSON.stringify(log.old_value, null, 2) : 'null'}
                              </pre>
                            </div>
                            <div>
                              <div className="text-xs font-medium text-emerald-400 mb-2">New Value</div>
                              <pre className="bg-background border border-border rounded p-3 text-xs font-mono text-muted-foreground overflow-x-auto">
                                {log.new_value ? JSON.stringify(log.new_value, null, 2) : 'null'}
                              </pre>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Load more
          </Button>
        </div>
      )}
    </div>
  );
}

function FilterSelect({ label, value, onChange, options, labelFor = humanize }: { label: string; value: string; onChange: (v: string) => void; options: string[]; labelFor?: (o: string) => string }) {
  return (
    <div className="space-y-1">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      <Select value={value} onValueChange={(v) => onChange(v ?? ALL)}>
        <SelectTrigger className="bg-background border-border"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All</SelectItem>
          {options.map((o) => <SelectItem key={o} value={o} className="capitalize">{labelFor(o)}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}
