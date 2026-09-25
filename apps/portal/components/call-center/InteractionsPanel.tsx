'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  getCallCenterInteractions,
  type InteractionRow,
  type InteractionKind,
  type InteractionFilters,
  type InteractionAgentOption,
} from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  History, PhoneCall, CalendarClock, Handshake, UserCog, ShieldQuestion,
  Loader2, X, ChevronRight,
} from 'lucide-react';

/**
 * Interactions history (Phase 6 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 6, scope item 1). "Have we ever spoken to this person, and what
 * happened" — one filterable table over the five sources
 * getCallCenterInteractions unions. See that file for why each source is read
 * off its own table rather than a generic Activity log.
 *
 * CUSTOMER/LEAD/PROPERTY ARE DEEP-LINK FILTERS, NOT TYPED INPUTS. They are
 * opaque ids, not something an agent can usefully type — they arrive via
 * `?customer=`/`?lead=`/`?property=` from a page that already knows the id
 * (the 360, a lead, a listing) and render here as a removable chip, exactly
 * like QueueScopeFilter's "Clear scope" affordance.
 */

const KIND_OPTIONS: { value: InteractionKind; label: string }[] = [
  { value: 'attempt', label: 'Call request' },
  { value: 'callback', label: 'Callback' },
  { value: 'on_behalf', label: 'On-behalf action' },
  { value: 'advisor_action', label: 'Advisor action' },
  { value: 'lister_chase', label: 'Lister chase' },
];

const KIND_LABEL: Record<InteractionKind, string> = Object.fromEntries(
  KIND_OPTIONS.map((o) => [o.value, o.label]),
) as Record<InteractionKind, string>;

const KIND_ICON: Record<InteractionKind, React.ComponentType<{ className?: string }>> = {
  attempt: PhoneCall,
  callback: CalendarClock,
  on_behalf: Handshake,
  advisor_action: UserCog,
  lister_chase: ShieldQuestion,
};

function fmtDateTime(d: Date | string): string {
  return new Date(d).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export interface InteractionsInitialFilters {
  kind?: InteractionKind;
  agentId?: string;
  from?: string;
  to?: string;
  outcome?: string;
  customerIdentityId?: string;
  customerLabel?: string;
  leadId?: string;
  propertyId?: string;
  propertyLabel?: string;
}

export function InteractionsPanel({
  initialRows,
  initialNextCursor,
  initialFilters,
  agentOptions,
}: {
  initialRows: InteractionRow[];
  initialNextCursor: string | null;
  initialFilters: InteractionsInitialFilters;
  agentOptions: InteractionAgentOption[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<InteractionRow[]>(initialRows);
  const [cursor, setCursor] = useState<string | null>(initialNextCursor);
  const [filters, setFilters] = useState<InteractionsInitialFilters>(initialFilters);
  const [pending, startTransition] = useTransition();

  const toApiFilters = (f: InteractionsInitialFilters): InteractionFilters => ({
    kind: f.kind,
    agentId: f.agentId || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    outcome: f.outcome || undefined,
    customerIdentityId: f.customerIdentityId,
    leadId: f.leadId,
    propertyId: f.propertyId,
  });

  const load = (next: InteractionsInitialFilters, opts?: { append?: boolean; cursorArg?: string }) =>
    startTransition(async () => {
      const res = await getCallCenterInteractions(toApiFilters(next), { cursor: opts?.cursorArg });
      if (res.error) return;
      setRows((prev) => (opts?.append ? [...prev, ...(res.data?.rows ?? [])] : res.data?.rows ?? []));
      setCursor(res.data?.nextCursor ?? null);
    });

  const applyFilters = (patch: Partial<InteractionsInitialFilters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    load(next);
  };

  const clearDeepLink = (key: 'customerIdentityId' | 'leadId' | 'propertyId') => {
    const next = { ...filters, [key]: undefined };
    if (key === 'customerIdentityId') next.customerLabel = undefined;
    if (key === 'propertyId') next.propertyLabel = undefined;
    setFilters(next);
    load(next);
    router.replace('/admin/call-center/interactions', { scroll: false });
  };

  const hasDeepLink = !!(filters.customerIdentityId || filters.leadId || filters.propertyId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <History className="h-5 w-5 text-primary" /> Interactions
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Every call request, callback, on-behalf action, advisor nudge and lister-chase dial —
          filterable, across every listing and every agent you can see.
        </p>
      </div>

      {hasDeepLink && (
        <div className="flex flex-wrap items-center gap-2">
          {filters.customerIdentityId && (
            <Badge variant="outline" className="gap-1.5 font-medium">
              Customer: {filters.customerLabel ?? filters.customerIdentityId}
              <button onClick={() => clearDeepLink('customerIdentityId')} aria-label="Clear customer filter">
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
          {filters.leadId && (
            <Badge variant="outline" className="gap-1.5 font-medium">
              Lead: {filters.leadId}
              <button onClick={() => clearDeepLink('leadId')} aria-label="Clear lead filter">
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
          {filters.propertyId && (
            <Badge variant="outline" className="gap-1.5 font-medium">
              Property: {filters.propertyLabel ?? filters.propertyId}
              <button onClick={() => clearDeepLink('propertyId')} aria-label="Clear property filter">
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3 rounded-xl ring-1 ring-foreground/10 bg-card p-3.5">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">Type</label>
          <Select
            value={filters.kind ?? 'all'}
            onValueChange={(v) => applyFilters({ kind: v === 'all' ? undefined : (v as InteractionKind) })}
          >
            <SelectTrigger className="h-9 w-44 bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {KIND_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {agentOptions.length > 0 && (
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Agent</label>
            <Select
              value={filters.agentId ?? 'all'}
              onValueChange={(v) => applyFilters({ agentId: v && v !== 'all' ? v : undefined })}
            >
              <SelectTrigger className="h-9 w-44 bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All agents</SelectItem>
                {agentOptions.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">From</label>
          <Input
            type="date"
            value={filters.from ?? ''}
            onChange={(e) => applyFilters({ from: e.target.value || undefined })}
            className="h-9 w-36 bg-background"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">To</label>
          <Input
            type="date"
            value={filters.to ?? ''}
            onChange={(e) => applyFilters({ to: e.target.value || undefined })}
            className="h-9 w-36 bg-background"
          />
        </div>
        <div className="space-y-1 flex-1 min-w-[160px]">
          <label className="text-xs font-medium text-muted-foreground">Outcome contains</label>
          <Input
            value={filters.outcome ?? ''}
            onChange={(e) => applyFilters({ outcome: e.target.value || undefined })}
            placeholder="e.g. converted, breached, reached"
            className="h-9 bg-background"
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl ring-1 ring-foreground/10 bg-card">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent border-border">
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Type</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Party</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Subject</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Outcome</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Agent</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">When</TableHead>
              <TableHead className="h-10" />
            </TableRow>
          </TableHeader>
          <TableBody className={pending ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="h-56 text-center">
                  <div className="flex flex-col items-center gap-2 py-6">
                    <History className="h-8 w-8 text-muted-foreground/60" />
                    <p className="text-sm font-medium text-foreground">No interactions match this filter</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => {
                const Icon = KIND_ICON[r.kind];
                return (
                  <TableRow
                    key={`${r.kind}:${r.id}`}
                    role="link"
                    tabIndex={0}
                    onClick={() => router.push(r.href)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); router.push(r.href); } }}
                    className="cursor-pointer border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <TableCell className="py-3">
                      <span className="inline-flex items-center gap-1.5 text-sm text-foreground whitespace-nowrap">
                        <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" /> {KIND_LABEL[r.kind]}
                      </span>
                    </TableCell>
                    <TableCell className="py-3">
                      <span className="text-sm font-medium text-foreground">{r.customer ?? '—'}</span>
                    </TableCell>
                    <TableCell className="py-3 max-w-[260px]">
                      <span className="block truncate text-sm text-muted-foreground" title={r.subject}>{r.subject}</span>
                      {r.note && <span className="block truncate text-xs text-muted-foreground/80" title={r.note}>{r.note}</span>}
                    </TableCell>
                    <TableCell className="py-3">
                      <Badge variant="outline" className="font-medium capitalize">{r.outcome.replace(/_/g, ' ')}</Badge>
                    </TableCell>
                    <TableCell className="py-3">
                      <span className="text-sm text-muted-foreground">{r.agent ?? '—'}</span>
                    </TableCell>
                    <TableCell className="py-3">
                      <span className="text-sm text-muted-foreground whitespace-nowrap">{fmtDateTime(r.at)}</span>
                    </TableCell>
                    <TableCell className="py-3">
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {cursor && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => load(filters, { append: true, cursorArg: cursor })} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Load more
          </Button>
        </div>
      )}

      {filters.customerIdentityId && (
        <p className="text-xs text-muted-foreground">
          <Link href={`/admin/call-center/customers/${filters.customerIdentityId}`} className="underline underline-offset-2 hover:text-foreground">
            Open this customer&rsquo;s full case history
          </Link>
        </p>
      )}
    </div>
  );
}
