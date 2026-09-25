'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  getUnifiedInboxRows,
  markContactAttemptUnreachable,
  logGhostCallAttempt,
  logListerVerificationAttempt,
  type InboxRow,
  type InboxSort,
  type CallCenterSubCity,
} from '@Gezalink/api';
import type { CallDisposition } from '@Gezalink/api/call-disposition';
import { CallOutcomeBar } from '@/components/call-center/CallOutcomeBar';
import { QueueScopeFilter, EMPTY_SCOPE, isScoped, type QueueScope } from '@/components/call-center/QueueScopeFilter';
import { ScheduleCallbackPanel } from '@/components/call-center/ScheduleCallbackPanel';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Inbox, PhoneCall, Search, Tag, Ghost, ShieldQuestion, ChevronRight, ChevronDown,
  Loader2, X, PhoneOff, CalendarClock,
} from 'lucide-react';

/**
 * The unified `All` tab (Phase 2 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 2, scope item 1–2). One table over the five queues' own rows,
 * projected by getUnifiedInboxRows — see that file for why the read model
 * itself does no fresh scoping or SLA derivation of its own.
 *
 * ROW ACTIONS. Every row's primary action is Open (click the row, or the
 * chevron) — it deep-links to the row's real detail screen, where every
 * existing action already lives. Two kinds get an inline quick-action on top of
 * that, because their "detail screen" IS this table's neighbourhood (their own
 * queue pages render inline row cards, not a per-row route):
 *   - `attempt`: Mark unreachable (Phase 2's other scope item), so a dead
 *     window doesn't need a trip to the attempt screen to close out.
 *   - `ghost` / `lister_chase`: Call, which reuses CallOutcomeBar exactly as
 *     their own queue pages do, logging through the SAME actions
 *     (logGhostCallAttempt / logListerVerificationAttempt) — no parallel dial
 *     ledger.
 * `offer` rows get Open only: an offer's on-behalf actions need the
 * negotiation state OfferAdvisorActions already renders — duplicating it here
 * would fork a second copy of logic that already exists once.
 *
 * CALLBACK (Phase 4) is its own quick action, independent of the one above —
 * `attempt` and `request` rows can open EITHER (hence `expanded` is keyed by
 * row AND which panel, not just the row), because each is a resolvable
 * CustomerIdentity's interaction and can carry the FK a Callback requires.
 * `offer`/`ghost`/`lister_chase` stay disabled: the party on a lister-chase or
 * ghost row is the LISTER, not a customer, and an offer's tenant has no
 * per-row context here to hang the callback off. "Assign" from the plan's §5
 * Phase 2 row-action list is deliberately NOT stubbed here: its real form is
 * Phase 3's advisor assignment override (resolver-by-default, override-with-
 * a-mandatory-reason), and a placeholder button here would risk shipping a
 * second, wrong mechanism ahead of its actual home.
 */

const KIND_LABEL: Record<InboxRow['kind'], string> = {
  attempt: 'Call request',
  request: 'Find me',
  offer: 'Offer',
  ghost: 'Ghost',
  lister_chase: 'Lister chase',
};

const KIND_ICON: Record<InboxRow['kind'], React.ComponentType<{ className?: string }>> = {
  attempt: PhoneCall,
  request: Search,
  offer: Tag,
  ghost: Ghost,
  lister_chase: ShieldQuestion,
};

const SLA_CLASSES: Record<InboxRow['sla_state'], string> = {
  normal: 'bg-muted text-muted-foreground border-transparent',
  warning: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  breached: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
};

const SLA_LABEL: Record<InboxRow['sla_state'], string> = {
  normal: 'On track',
  warning: 'Warning',
  breached: 'Breached',
};

function relativeAge(d: Date): string {
  const ms = Date.now() - new Date(d).getTime();
  const mins = Math.round(ms / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** Inline "Mark unreachable" for an `attempt` row — Phase 2's other scope item. */
function UnreachableAction({ row, onDone }: { row: InboxRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <PhoneOff className="h-3.5 w-3.5" /> Mark unreachable
      </Button>
    );
  }

  return (
    <div className="space-y-2 max-w-md">
      <Textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="What happened — e.g. '3 rings, no answer, tried twice more'"
        className="bg-background"
        rows={2}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={pending || !note.trim()}
          onClick={() =>
            start(async () => {
              const res = await markContactAttemptUnreachable({ attemptId: row.id, note });
              if (res.error) { setError(res.error.message); return; }
              onDone();
            })
          }
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Confirm
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => { setOpen(false); setNote(''); setError(null); }}>
          Cancel
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Inline Call, reusing CallOutcomeBar exactly as GhostQueuePanel / ListerVerificationPanel do. */
function CallAction({ row, onDone }: { row: InboxRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} disabled={!row.phone}>
        <PhoneCall className="h-3.5 w-3.5" /> Call
      </Button>
    );
  }
  const label = row.kind === 'ghost' ? 'Party awaited' : 'Lister';
  const onLog = async (disposition: CallDisposition, note: string) => {
    const res =
      row.kind === 'ghost'
        ? await logGhostCallAttempt(row.id, disposition, note)
        : await logListerVerificationAttempt(row.id, disposition, note);
    if (res.error) return { error: res.error.message };
    onDone();
    return {};
  };
  return (
    <div className="max-w-md">
      <CallOutcomeBar phone={row.phone} name={row.customer} label={label} onLog={onLog} />
    </div>
  );
}

export function UnifiedInboxQueue({
  initialRows,
  initialNextCursor,
  subCities,
}: {
  initialRows: InboxRow[];
  initialNextCursor: string | null;
  subCities: CallCenterSubCity[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<InboxRow[]>(initialRows);
  const [cursor, setCursor] = useState<string | null>(initialNextCursor);
  const [sort, setSort] = useState<InboxSort>('newest');
  const [scope, setScope] = useState<QueueScope>(EMPTY_SCOPE);
  // Two independent quick actions can now open per row (the pre-existing one —
  // Mark unreachable / Call — and Phase 4's Callback), so the open panel is keyed
  // by which one, not just which row.
  const [expanded, setExpanded] = useState<{ key: string; mode: 'quick' | 'callback' } | null>(null);
  const [pending, startTransition] = useTransition();

  const load = (opts: { sort?: InboxSort; scope?: QueueScope; append?: boolean; cursorArg?: string }) =>
    startTransition(async () => {
      const nextSort = opts.sort ?? sort;
      const nextScope = opts.scope ?? scope;
      const res = await getUnifiedInboxRows({
        sort: nextSort,
        cursor: opts.cursorArg,
        subCityIds: nextScope.subCityIds,
        propertyTypes: nextScope.propertyTypes,
      });
      if (res.error) return;
      setRows((prev) => (opts.append ? [...prev, ...(res.data ?? [])] : res.data ?? []));
      setCursor(res.nextCursor);
    });

  const changeSort = (s: InboxSort) => { setSort(s); load({ sort: s }); };
  const changeScope = (next: QueueScope) => { setScope(next); load({ scope: next }); };
  const refresh = () => { setExpanded(null); load({}); };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <Inbox className="h-5 w-5 text-primary" /> All
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Every open row across the five queues, one table — Call Requests, Find Me, Offers, Ghost and
          Lister Chase. The five tabs above still hold the full working screen for each; this is the
          shift-wide view.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg border border-border p-1">
            <button
              onClick={() => changeSort('newest')}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors ${sort === 'newest' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              Newest
            </button>
            <button
              onClick={() => changeSort('urgent')}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors ${sort === 'urgent' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              Most urgent
            </button>
          </div>
          {/* Only narrows attempt/request rows — offers, ghost and lister chases
              are platform-wide, matching their own dedicated queue pages (none of
              which offer this filter either). */}
          <QueueScopeFilter subCities={subCities} scope={scope} onChange={changeScope} disabled={pending} />
        </div>
        {isScoped(scope) && (
          <Button variant="ghost" size="sm" onClick={() => changeScope(EMPTY_SCOPE)} className="text-muted-foreground">
            <X className="h-3.5 w-3.5" /> Clear scope
          </Button>
        )}
      </div>

      <div className="overflow-hidden rounded-xl ring-1 ring-foreground/10 bg-card">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent border-border">
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Queue</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Who</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Subject</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Received</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">SLA</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Assigned</TableHead>
              <TableHead className="h-10" />
            </TableRow>
          </TableHeader>
          <TableBody className={pending ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="h-56 text-center">
                  <div className="flex flex-col items-center gap-2 py-6">
                    <Inbox className="h-8 w-8 text-muted-foreground/60" />
                    <p className="text-sm font-medium text-foreground">Nothing open</p>
                    <p className="text-xs text-muted-foreground">
                      {isScoped(scope) ? 'Nothing matches the sub-cities and property types you’re covering.' : 'Every queue is clear.'}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => {
                const Icon = KIND_ICON[r.kind];
                const rowKey = `${r.kind}:${r.id}`;
                const isOpen = expanded?.key === rowKey && expanded.mode === 'quick';
                const isCallbackOpen = expanded?.key === rowKey && expanded.mode === 'callback';
                const canQuickAction = (r.kind === 'attempt' && r.status === 'pending') || r.kind === 'ghost' || r.kind === 'lister_chase';
                // A callback needs an interaction that carries a resolvable customer
                // identity — attempt and request rows do; offer/ghost/lister_chase
                // don't (the party on a lister-chase row is the LISTER, not a
                // CustomerIdentity), so the button stays disabled there rather than
                // scheduling a callback the customer-identity FK can't satisfy.
                const canScheduleCallback = r.kind === 'attempt' || r.kind === 'request';
                return (
                  <React.Fragment key={rowKey}>
                    <TableRow
                      role="link"
                      tabIndex={0}
                      onClick={() => router.push(r.href)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); router.push(r.href); } }}
                      className="cursor-pointer border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      <TableCell className="py-3">
                        <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
                          <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" /> {KIND_LABEL[r.kind]}
                        </span>
                      </TableCell>
                      <TableCell className="py-3">
                        <span className="text-sm font-medium text-foreground">{r.customer}</span>
                      </TableCell>
                      <TableCell className="py-3 max-w-[220px]">
                        <span className="block truncate text-sm text-muted-foreground">{r.subject}</span>
                      </TableCell>
                      <TableCell className="py-3">
                        <span className="text-sm text-muted-foreground">{relativeAge(r.received_at)}</span>
                      </TableCell>
                      <TableCell className="py-3">
                        <Badge variant="outline" className={`font-medium ${SLA_CLASSES[r.sla_state]}`}>
                          {SLA_LABEL[r.sla_state]}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-3">
                        <span className="text-sm text-muted-foreground">{r.assigned_to ?? '—'}</span>
                      </TableCell>
                      <TableCell className="py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!canScheduleCallback}
                            title={canScheduleCallback ? undefined : 'No customer to call back on this row'}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!canScheduleCallback) return;
                              setExpanded(isCallbackOpen ? null : { key: rowKey, mode: 'callback' });
                            }}
                            className="hidden sm:inline-flex text-muted-foreground"
                          >
                            <CalendarClock className="h-3.5 w-3.5" /> Callback
                          </Button>
                          {canQuickAction && (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={(e) => { e.stopPropagation(); setExpanded(isOpen ? null : { key: rowKey, mode: 'quick' }); }}
                              aria-label={isOpen ? 'Hide quick actions' : 'Show quick actions'}
                            >
                              {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    {(isOpen || isCallbackOpen) && (
                      <TableRow className="hover:bg-transparent border-border bg-muted/20">
                        <TableCell colSpan={7} className="py-3">
                          {isCallbackOpen ? (
                            <ScheduleCallbackPanel
                              variant="compact"
                              context={
                                r.kind === 'attempt'
                                  ? { kind: 'contact_attempt', contactAttemptId: r.id }
                                  : { kind: 'property_request', propertyRequestId: r.id }
                              }
                              onScheduled={refresh}
                            />
                          ) : r.kind === 'attempt' ? (
                            <UnreachableAction row={r} onDone={refresh} />
                          ) : (
                            <CallAction row={r} onDone={refresh} />
                          )}
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {cursor && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => load({ append: true, cursorArg: cursor })} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Load more
          </Button>
        </div>
      )}
    </div>
  );
}
