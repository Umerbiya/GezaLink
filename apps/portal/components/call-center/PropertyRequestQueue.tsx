'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  getPendingPropertyRequests,
  getPropertyRequestStats,
  type PropertyRequestRow,
  type PropertyRequestStats,
  type PropertyRequestView,
  type CallCenterSubCity,
} from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { StatTile } from '@/components/ui/stat-tile';
import { QueueScopeFilter, EMPTY_SCOPE, isScoped, type QueueScope } from '@/components/call-center/QueueScopeFilter';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Search, Inbox, MapPin, ChevronRight, Hourglass, CheckCircle2, MessageSquare } from 'lucide-react';

/**
 * Find-Me-Property queue (Phase 4). The outbound half of call-center intake: the
 * customer told us what they want and an agent's job is to FIND it.
 *
 * Structurally different from the contact-attempt queue next door, for a reason
 * that is the whole point of the feature: there is no listing column, because no
 * listing has been found yet. What the row shows instead is the REQUIREMENT,
 * rendered from typed columns the submission extracted — never parsed out of the
 * saved-search JSON at read time.
 */
function waitingFor(createdAt: Date): { label: string; stale: boolean } {
  const ms = Date.now() - new Date(createdAt).getTime();
  const mins = Math.floor(ms / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) return { label: `${days}d waiting`, stale: true };
  if (hours >= 1) return { label: `${hours}h waiting`, stale: hours >= 24 };
  return { label: `${mins}m waiting`, stale: false };
}

export function PropertyRequestQueue({
  initialRows,
  initialNextCursor,
  stats: initialStats,
  subCities,
}: {
  initialRows: PropertyRequestRow[];
  initialNextCursor: string | null;
  stats: PropertyRequestStats;
  subCities: CallCenterSubCity[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<PropertyRequestRow[]>(initialRows);
  const [cursor, setCursor] = useState<string | null>(initialNextCursor);
  const [view, setView] = useState<PropertyRequestView>('open');
  // Sub-city / property-type narrowing (Phase 6, C5.3) — the same two axes the
  // contact-attempt queue gained, matched here against a brief's STATED
  // preference and its list of acceptable types (see requirementFilterClause).
  const [scope, setScope] = useState<QueueScope>(EMPTY_SCOPE);
  const [stats, setStats] = useState<PropertyRequestStats>(initialStats);
  const [pending, startTransition] = useTransition();

  const load = (opts: { view?: PropertyRequestView; scope?: QueueScope }) =>
    startTransition(async () => {
      const nextView = opts.view ?? view;
      const nextScope = opts.scope ?? scope;
      setView(nextView);
      setScope(nextScope);
      const [res, statsRes] = await Promise.all([
        getPendingPropertyRequests({ view: nextView, subCityIds: nextScope.subCityIds, propertyTypes: nextScope.propertyTypes }),
        getPropertyRequestStats({ subCityIds: nextScope.subCityIds, propertyTypes: nextScope.propertyTypes }),
      ]);
      if (res.error) return;
      setRows(res.data ?? []);
      setCursor(res.nextCursor);
      if (statsRes.data) setStats(statsRes.data);
    });

  const loadMore = () =>
    startTransition(async () => {
      if (!cursor) return;
      const res = await getPendingPropertyRequests({
        cursor, view, subCityIds: scope.subCityIds, propertyTypes: scope.propertyTypes,
      });
      if (res.error) return;
      setRows((prev) => [...prev, ...(res.data ?? [])]);
      setCursor(res.nextCursor);
    });

  const open = (id: string) => router.push(`/admin/call-center/requests/${id}`);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <Search className="h-5 w-5 text-primary" /> Property Requests
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Customers who asked us to find a property for them. Match one to a listing to open a lead.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {/* Each tile filters the table to exactly the rows it counts — StatTile's
            own contract, and the reason these are real views rather than decoration. */}
        <StatTile
          label="Open requests"
          value={stats.pending}
          icon={Inbox}
          tone="neutral"
          active={view === 'open'}
          onClick={() => load({ view: 'open' })}
        />
        {/* These rows never expire, so "waiting too long" is the only starvation
            signal there is — the contact queue's countdown has no equivalent here. */}
        <StatTile
          label="Waiting over 24h"
          value={stats.agingOver24h}
          icon={Hourglass}
          tone="amber"
          active={view === 'aging'}
          onClick={() => load({ view: 'aging' })}
        />
        <StatTile
          label="Matched today"
          value={stats.matchedToday}
          icon={CheckCircle2}
          tone="neutral"
          active={view === 'matched_today'}
          onClick={() => load({ view: 'matched_today' })}
        />
      </div>

      <QueueScopeFilter subCities={subCities} scope={scope} onChange={(next) => load({ scope: next })} disabled={pending} />

      <div className="overflow-hidden rounded-xl ring-1 ring-foreground/10 bg-card">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent border-border">
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Looking for</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Customer</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Area</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                {view === 'matched_today' ? 'Status' : 'Waiting'}
              </TableHead>
              <TableHead className="h-10" />
            </TableRow>
          </TableHeader>
          <TableBody className={pending ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={5} className="h-56 text-center">
                  <div className="flex flex-col items-center gap-2 py-6">
                    <Inbox className="h-8 w-8 text-muted-foreground/60" />
                    <p className="text-sm font-medium text-foreground">
                      {view === 'aging'
                        ? 'Nothing has been waiting over 24 hours'
                        : view === 'matched_today'
                          ? 'Nothing matched yet today'
                          : 'No open property requests'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {isScoped(scope)
                        ? 'Nothing matches the sub-cities and property types you\u2019re covering.'
                        : view === 'open'
                          ? 'Requests appear here when a customer asks us to find something for them.'
                          : 'Switch back to open requests to see the full queue.'}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => {
                const w = waitingFor(r.created_at);
                return (
                  <TableRow
                    key={r.id}
                    role="link"
                    tabIndex={0}
                    onClick={() => open(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(r.id); }
                    }}
                    className="cursor-pointer border-border"
                  >
                    <TableCell className="max-w-md">
                      <div className="flex items-start gap-2">
                        <span className="text-sm text-foreground">{r.summary}</span>
                        {r.has_notes && (
                          <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Has notes" />
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-xs text-muted-foreground">{r.tenant_tag}</span>
                    </TableCell>
                    <TableCell>
                      {r.sub_city ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="h-3 w-3" /> {r.sub_city}
                          {r.city ? `, ${r.city}` : ''}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground/60">Anywhere</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {view === 'matched_today' ? (
                        <span className="text-xs text-muted-foreground">{r.status}</span>
                      ) : (
                        <span
                          className={
                            w.stale
                              ? 'rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400'
                              : 'text-xs text-muted-foreground'
                          }
                        >
                          {w.label}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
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
          <Button variant="outline" onClick={loadMore} disabled={pending}>Load more</Button>
        </div>
      )}
    </div>
  );
}
