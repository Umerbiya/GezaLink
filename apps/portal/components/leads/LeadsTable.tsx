'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useRealtimeTopics } from '@/hooks/use-realtime-topics';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  Inbox, Sparkles, CheckCircle2, AlertTriangle, Clock, MapPin, User, PhoneCall,
  Search, X, SearchX, ArrowRight, History,
} from 'lucide-react';
import { LeadStatusBadge, LEAD_STATUS_LABELS, slaState } from './lead-meta';
import { formatETB } from '@/lib/utils';
import { formatDateShort } from '@/components/users/user-meta';

interface LeadRow {
  id: string;
  prospect_name: string;
  prospect_contact: string;
  status: string;
  allow_direct_call: boolean;
  sla_due_at: string | Date | null;
  sla_breached: boolean;
  escalated_at: string | Date | null;
  created_at: string | Date;
  listing: { title: string; price: string; sub_city: { name: string } };
  /**
   * Phase 2 — total cases this customer has across ALL listings, from getLeads'
   * single grouped count. 0 means the lead isn't linked to an identity (every
   * pre-Phase-2 lead), 1 means a first-time customer; only >1 is a returning one.
   */
  customer_case_count?: number;
}

// Statuses offered in the toolbar dropdown, in pipeline order.
const FILTERABLE_STATUSES = [
  'new', 'unlocked', 'contacted', 'qualified', 'showing_scheduled',
  'negotiating', 'converted', 'archived',
];

export function LeadsTable({ initialLeads, adminProfileId }: { initialLeads: LeadRow[]; adminProfileId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [leads, setLeads] = useState<LeadRow[]>(initialLeads);
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  // Ticks once a minute so the live SLA countdown re-renders without a refetch.
  const [now, setNow] = useState(() => Date.now());

  const statusFilter = searchParams.get('status') ?? '';
  const slaFilter = searchParams.get('sla') ?? ''; // '' | 'breached'

  React.useEffect(() => setLeads(initialLeads), [initialLeads]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Realtime: keep the SubCity admin's board live as leads are routed / updated.
  //
  // This was a Supabase Realtime `postgres_changes` subscription on `leads`,
  // filtered by `assigned_subcity_admin_id`. It returned nothing for some time
  // before this: `public.leads` had RLS enabled with zero policies and no grant
  // to `anon`/`authenticated`, so the channel subscribed and no row ever
  // arrived — the table was only ever refreshed by navigation.
  //
  // Phase 5 replaces it with `GET /v1/events?topics=leads:<adminProfileId>`,
  // fed by a `pg_notify` trigger on `leads` INSERT/UPDATE
  // (`20260929120000_realtime_notify_triggers`) that fires whenever
  // `assigned_subcity_admin_id` matches — the same scope the old filter
  // expressed. Unlike the old subscription, the SSE event carries no payload,
  // so a full `router.refresh()` stands in for the old per-row
  // `getLeadDetail()` fetch-and-merge.
  // Phase 2.9: the `leads:` topic and its trigger are gone (nothing writes leads any
  // more); the same refresh now rides `requirements:<advisor id>`. Stage 3 replaces
  // this table with the requirement inbox.
  useRealtimeTopics([`requirements:${adminProfileId}`], useCallback(() => router.refresh(), [router]));

  const updateParams = (patch: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(patch).forEach(([k, v]) => {
      if (v === null || v === '') params.delete(k);
      else params.set(k, v);
    });
    setPage(1);
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  };

  // ── Stats computed from the full (unfiltered) set ─────────────────────────
  const stats = useMemo(() => {
    let newCount = 0, converted = 0, breached = 0;
    for (const l of leads) {
      if (l.status === 'new') newCount++;
      if (l.status === 'converted') converted++;
      const s = slaState(l, now);
      if (s.breached && l.status !== 'converted' && l.status !== 'archived') breached++;
    }
    return { total: leads.length, newCount, converted, breached };
  }, [leads, now]);

  // ── Filter + search ───────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return leads.filter((l) => {
      if (statusFilter && l.status !== statusFilter) return false;
      if (slaFilter === 'breached') {
        const s = slaState(l, now);
        if (!s.breached || l.status === 'converted' || l.status === 'archived') return false;
      }
      if (q) {
        const hay = `${l.prospect_name} ${l.prospect_contact} ${l.listing.title}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [leads, statusFilter, slaFilter, searchInput, now]);

  const hasActiveFilters = Boolean(statusFilter || slaFilter || searchInput.trim());
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ status: null, sla: null });
  };

  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const columns: ColumnDef<LeadRow>[] = useMemo(() => [
    {
      accessorKey: 'prospect_name',
      header: 'Prospect',
      cell: ({ row }) => {
        const l = row.original;
        return (
          <Link href={`/admin/leads/${l.id}`} className="flex items-center gap-3 group">
            <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <User className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground line-clamp-1 flex items-center gap-2 group-hover:underline">
                {l.prospect_name}
                {l.allow_direct_call && (
                  <span title="Prospect opted in to a direct call">
                    <PhoneCall className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
                  </span>
                )}
                {/* Returning customer (Phase 2): this person already has a case on
                    another listing. Same conditional icon-badge pattern as the
                    direct-call flag beside it. Shown only above 1 — a badge that
                    appears on every row teaches operators to ignore it. */}
                {(l.customer_case_count ?? 0) > 1 && (
                  <span title={`Returning customer — ${l.customer_case_count! - 1} other case(s) on file`}>
                    <History className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                  </span>
                )}
              </p>
              <p className="text-xs text-muted-foreground">{formatDateShort(l.created_at)}</p>
            </div>
          </Link>
        );
      },
    },
    {
      id: 'listing',
      header: 'Listing',
      cell: ({ row }) => (
        <div className="min-w-0">
          <p className="text-sm text-foreground line-clamp-1">{row.original.listing.title}</p>
          <p className="text-xs text-muted-foreground">{formatETB(row.original.listing.price)}</p>
        </div>
      ),
    },
    {
      id: 'location',
      header: 'Sub-City',
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          {row.original.listing.sub_city.name}
        </span>
      ),
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <LeadStatusBadge status={row.original.status} />,
    },
    {
      id: 'sla',
      header: 'SLA Timer',
      cell: ({ row }) => {
        const l = row.original;
        const s = slaState(l, now);
        const done = l.status === 'converted' || l.status === 'archived';
        if (done) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <div className="flex items-center gap-1.5">
            {s.breached ? (
              <AlertTriangle className={`h-4 w-4 ${s.iconTone}`} />
            ) : (
              <Clock className={`h-4 w-4 ${s.iconTone}`} />
            )}
            <span className={`text-sm font-medium tabular-nums ${s.tone}`}>{s.label}</span>
            {l.escalated_at && (
              <span title="Escalated to City Admin">
                <AlertTriangle className="h-3.5 w-3.5 text-red-500 ml-0.5" />
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: () => <div className="text-right">Action</div>,
      cell: ({ row }) => (
        <div className="flex justify-end">
          <Link href={`/admin/leads/${row.original.id}`}>
            <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
              View <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      ),
    },
  ], [now]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Leads</h1>
          <p className="text-sm text-muted-foreground">
            {stats.total} {stats.total === 1 ? 'lead' : 'leads'} routed to your desk — enforce the 2-hour SLA.
          </p>
        </div>
      </div>

      {/* Stat tiles — click to filter the table below */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="Total leads"
          value={stats.total}
          icon={Inbox}
          tone="neutral"
          active={!statusFilter && !slaFilter}
          onClick={() => updateParams({ status: null, sla: null })}
        />
        <StatTile
          label="Awaiting action"
          value={stats.newCount}
          icon={Sparkles}
          tone="amber"
          active={statusFilter === 'new'}
          onClick={() => updateParams({ status: 'new', sla: null })}
        />
        <StatTile
          label="SLA breached"
          value={stats.breached}
          icon={AlertTriangle}
          tone="red"
          active={slaFilter === 'breached'}
          onClick={() => updateParams({ status: null, sla: 'breached' })}
        />
        <StatTile
          label="Converted"
          value={stats.converted}
          icon={CheckCircle2}
          tone="emerald"
          active={statusFilter === 'converted'}
          onClick={() => updateParams({ status: 'converted', sla: null })}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => { setSearchInput(e.target.value); setPage(1); }}
            placeholder="Search by prospect, contact or listing…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={statusFilter || 'any'}
            onValueChange={(v: string | null) => v && updateParams({ status: v === 'any' ? null : v, sla: null })}
          >
            <SelectTrigger className="h-9 w-[180px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any status</SelectItem>
              {FILTERABLE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>{LEAD_STATUS_LABELS[s]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="text-muted-foreground">
              <X className="h-3.5 w-3.5" /> Clear
            </Button>
          )}
        </div>
      </div>

      {/* Table */}
      <DataTable
        columns={columns}
        data={pageRows}
        pagination={{
          page: safePage,
          pageSize,
          total,
          onPageChange: setPage,
          onPageSizeChange: (size) => { setPageSize(size); setPage(1); },
        }}
        emptyState={
          hasActiveFilters ? (
            <div className="flex flex-col items-center gap-2 py-6">
              <SearchX className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No matching leads</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">
                Clear filters
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <Inbox className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No leads yet</p>
              <p className="text-xs text-muted-foreground">New tenant enquiries routed to you will appear here.</p>
            </div>
          )
        }
      />
    </div>
  );
}
