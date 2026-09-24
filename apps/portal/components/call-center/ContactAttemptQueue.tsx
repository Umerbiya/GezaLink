'use client';

import React, { useState, useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  getPendingContactAttempts,
  getContactAttemptStats,
  matchContactAttempt,
  type ContactAttemptRow,
  type ContactAttemptStats,
  type CallCenterSubCity,
} from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { listingMediaUrl } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { StatTile } from '@/components/ui/stat-tile';
import { QueueScopeFilter, EMPTY_SCOPE, isScoped, type QueueScope } from '@/components/call-center/QueueScopeFilter';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  PhoneCall, Search, Clock, MapPin, Loader2, ChevronRight, Inbox,
  AlarmClockOff, Star, X,
} from 'lucide-react';

function countdown(expiresAt: Date): { label: string; tone: 'ok' | 'warn' | 'expired' } {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return { label: 'Expired', tone: 'expired' };
  const mins = Math.floor(ms / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const label = h > 0 ? `${h}h ${m}m left` : `${m}m left`;
  return { label, tone: mins < 30 ? 'warn' : 'ok' };
}

const COUNTDOWN_CLASSES: Record<ReturnType<typeof countdown>['tone'], string> = {
  ok: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  warn: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  expired: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
};

export function ContactAttemptQueue({
  initialRows,
  initialNextCursor,
  stats: initialStats,
  subCities,
}: {
  initialRows: ContactAttemptRow[];
  initialNextCursor: string | null;
  stats: ContactAttemptStats;
  subCities: CallCenterSubCity[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<ContactAttemptRow[]>(initialRows);
  const [cursor, setCursor] = useState<string | null>(initialNextCursor);
  const [sort, setSort] = useState<'newest' | 'expiring'>('newest');
  const [highValueOnly, setHighValueOnly] = useState(false);
  // Sub-city / property-type narrowing (Phase 6, C5.3). The tiles re-count under
  // it too — a tile is the filter button for the slice it shows, so counting a
  // wider set than the table lists is the one thing StatTile promises never
  // happens.
  const [scope, setScope] = useState<QueueScope>(EMPTY_SCOPE);
  const [stats, setStats] = useState<ContactAttemptStats>(initialStats);
  const [phone, setPhone] = useState('');
  // WhatsApp / Telegram are first-class reach channels ("Talk to GezaLink" offers
  // all three), so the operator can identify a customer who never rang.
  const [whatsapp, setWhatsapp] = useState('');
  const [telegram, setTelegram] = useState('');
  const [matchedId, setMatchedId] = useState<string | null>(null);
  const [matchMsg, setMatchMsg] = useState<string | null>(null);
  const [, forceTick] = useState(0);
  const [pending, startTransition] = useTransition();

  // Refresh countdown labels every 30s.
  useEffect(() => {
    const id = setInterval(() => forceTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const load = (opts: {
    sort?: 'newest' | 'expiring';
    highValueOnly?: boolean;
    scope?: QueueScope;
    append?: boolean;
    cursorArg?: string;
  }) =>
    startTransition(async () => {
      const nextSort = opts.sort ?? sort;
      const nextHighValue = opts.highValueOnly ?? highValueOnly;
      const nextScope = opts.scope ?? scope;
      const [res, statsRes] = await Promise.all([
        getPendingContactAttempts({
          sort: nextSort,
          cursor: opts.cursorArg,
          highValueOnly: nextHighValue,
          subCityIds: nextScope.subCityIds,
          propertyTypes: nextScope.propertyTypes,
        }),
        // Paging doesn't change the counts, so don't re-ask for them.
        opts.append ? Promise.resolve(null) : getContactAttemptStats({ subCityIds: nextScope.subCityIds, propertyTypes: nextScope.propertyTypes }),
      ]);
      if (res.error) return;
      setRows((prev) => (opts.append ? [...prev, ...(res.data ?? [])] : res.data ?? []));
      setCursor(res.nextCursor);
      if (statsRes?.data) setStats(statsRes.data);
    });

  const changeSort = (s: 'newest' | 'expiring') => { setSort(s); load({ sort: s }); };
  const toggleHighValue = () => {
    const next = !highValueOnly;
    setHighValueOnly(next);
    load({ highValueOnly: next });
  };
  const changeScope = (next: QueueScope) => { setScope(next); load({ scope: next }); };
  const clearFilters = () => {
    setSort('newest');
    setHighValueOnly(false);
    load({ sort: 'newest', highValueOnly: false });
  };
  // The scope filter is deliberately NOT cleared by the tiles: sub-city is who an
  // agent is covering this shift, not which slice of their own queue they're
  // looking at, so switching tiles inside it must keep it.
  const hasActiveFilters = sort !== 'newest' || highValueOnly;

  const anySignal = !!(phone.trim() || whatsapp.trim() || telegram.trim());

  const doMatch = () => {
    setMatchMsg(null);
    startTransition(async () => {
      // Also CAPTURES these details onto the matched attempt (Phase 2). Previously
      // the typed phone was used for the lookup and discarded, which is why a guest
      // web caller had no contact record at all — the web tap stores only a device
      // id, so nothing could key their identity.
      const res = await matchContactAttempt({ phone, whatsapp, telegram });
      if (res.error) { setMatchMsg(res.error.message); return; }
      if (res.data) { setMatchedId(res.data.id); setMatchMsg('Match found, highlighted below — contact details saved.'); }
      else { setMatchedId(null); setMatchMsg('No pending request matches those details.'); }
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <PhoneCall className="h-5 w-5 text-primary" /> Call Center
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Live &ldquo;Call GezaLink&rdquo; requests awaiting conversion into a lead.
          </p>
        </div>
      </div>

      {/* Stat tiles — click to filter the queue below */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile
          label="Pending requests"
          value={stats.pending}
          icon={Inbox}
          tone="neutral"
          active={!hasActiveFilters}
          onClick={clearFilters}
        />
        <StatTile
          label="Expiring within 30m"
          value={stats.expiringSoon}
          icon={AlarmClockOff}
          tone="amber"
          active={sort === 'expiring'}
          onClick={() => changeSort('expiring')}
        />
        <StatTile
          label="High-value listings"
          value={stats.highValue}
          icon={Star}
          tone="red"
          active={highValueOnly}
          onClick={toggleHighValue}
        />
      </div>

      {/* Identify the customer — match AND capture (Phase 2) */}
      <div className="rounded-xl ring-1 ring-foreground/10 bg-card p-4 space-y-3">
        <div>
          <p className="text-sm font-medium text-foreground">Identify the customer (while on a call)</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Whatever they give you is saved to their record, so they&rsquo;re recognised next time —
            even on a different listing.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1 space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Phone</label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09XXXXXXXX or +251…" className="h-9" />
          </div>
          <div className="flex-1 space-y-1">
            <label className="text-xs font-medium text-muted-foreground">WhatsApp</label>
            <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="09XXXXXXXX" className="h-9" />
          </div>
          <div className="flex-1 space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Telegram</label>
            <Input value={telegram} onChange={(e) => setTelegram(e.target.value)} placeholder="@handle or phone" className="h-9" />
          </div>
          <Button onClick={doMatch} disabled={pending || !anySignal} variant="outline">
            <Search className="h-4 w-4" /> Find
          </Button>
        </div>
        {matchMsg && <span className="text-xs text-muted-foreground">{matchMsg}</span>}
      </div>

      {/* Toolbar */}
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
              onClick={() => changeSort('expiring')}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors ${sort === 'expiring' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              About to expire
            </button>
          </div>
          <QueueScopeFilter subCities={subCities} scope={scope} onChange={changeScope} disabled={pending} />
        </div>
        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="text-muted-foreground">
            <X className="h-3.5 w-3.5" /> Clear filters
          </Button>
        )}
      </div>

      {/* Queue table */}
      <div className="overflow-hidden rounded-xl ring-1 ring-foreground/10 bg-card">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent border-border">
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Listing</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Caller</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Requested</TableHead>
              <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Expires</TableHead>
              <TableHead className="h-10" />
            </TableRow>
          </TableHeader>
          <TableBody className={pending ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={5} className="h-56 text-center">
                  <div className="flex flex-col items-center gap-2 py-6">
                    <Inbox className="h-8 w-8 text-muted-foreground/60" />
                    <p className="text-sm font-medium text-foreground">The queue is empty</p>
                    <p className="text-xs text-muted-foreground">
                      {isScoped(scope)
                        ? 'Nothing matches the sub-cities and property types you\u2019re covering.'
                        : 'New \u201cCall GezaLink\u201d requests will appear here.'}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => {
                const cd = countdown(r.expires_at);
                return (
                  <TableRow
                    key={r.id}
                    role="link"
                    tabIndex={0}
                    onClick={() => router.push(`/admin/call-center/${r.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        router.push(`/admin/call-center/${r.id}`);
                      }
                    }}
                    className={`cursor-pointer border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${matchedId === r.id ? 'bg-primary/5 hover:bg-primary/10' : ''}`}
                  >
                    <TableCell className="py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {r.listing.thumbnail ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={listingMediaUrl(r.listing.thumbnail)} alt="" className="h-11 w-11 rounded-lg object-cover shrink-0" />
                        ) : (
                          <div className="h-11 w-11 rounded-lg bg-muted shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-medium text-foreground">{r.listing.title}</p>
                            {r.is_high_value && (
                              <Badge variant="outline" className="shrink-0 font-medium bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400">
                                High-value
                              </Badge>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1"><MapPin className="h-3 w-3 shrink-0" />{r.listing.city} · {r.listing.sub_city}</span>
                            <span>{formatETB(r.listing.price)}</span>
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="py-3">
                      <span className="font-mono text-sm text-foreground">#{r.tenant_tag}</span>
                    </TableCell>
                    <TableCell className="py-3">
                      <span className="text-sm text-muted-foreground">{new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </TableCell>
                    <TableCell className="py-3">
                      <Badge variant="outline" className={`font-medium gap-1 ${COUNTDOWN_CLASSES[cd.tone]}`}>
                        <Clock className="h-3 w-3" /> {cd.label}
                      </Badge>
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
          <Button variant="outline" onClick={() => load({ append: true, cursorArg: cursor })} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Load more
          </Button>
        </div>
      )}
    </div>
  );
}
