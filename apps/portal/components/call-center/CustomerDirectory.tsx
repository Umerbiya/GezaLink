'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  searchCustomers,
  type CustomerSearchResult,
  type CustomerSearchRow,
  type CallCenterSubCity,
} from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { FindMeBriefPanel } from '@/components/call-center/FindMeBriefPanel';
import {
  Users, Search, Phone, MessageCircle, Send, Loader2, ChevronRight,
  UserSearch, EyeOff, Info,
} from 'lucide-react';

/**
 * Customer lookup (Phase 1 — docs/callcenter/sep_25_implementationplan.md §3.1).
 *
 * THE MISSING FRONT DOOR. The customer-360 at /customers/[identityId] has been
 * live since Phase 2, reachable only by following a link from a lead or an
 * attempt that already knew the identity id. Step 2 of the call center's own
 * operating model — receive, then IDENTIFY — therefore had no entry point at all:
 * when somebody rings in cold, the agent's first move is to type the number
 * showing on their handset, and there was nowhere to type it. This is that box.
 *
 * WHY THE RESULT ROWS ARE THIN. Everything worth knowing about a customer is one
 * click away on the 360, which is already built and already scoped. A directory
 * that re-rendered the case history inline would be a second, divergable version
 * of that screen — so each row carries only what an agent needs to pick the right
 * person off a list of near-identical guests: who they are, how we reach them,
 * how much live work they have, and when we last spoke.
 *
 * WHY "NO MATCH" IS A SCREEN AND NOT AN EMPTY TABLE. A cold caller we have no
 * record of, who wants something we have not listed, IS a find-me brief — the
 * third intake channel, which until now had only customer-side entry points. So
 * the no-match state offers to take one (see FindMeBriefPanel), and shows how the
 * query was READ, because the likeliest reason a lookup misses is that the thing
 * typed was not a resolvable phone number at all.
 */

const CHANNEL_ICON: Record<string, React.ElementType> = {
  phone: Phone,
  whatsapp: MessageCircle,
  telegram: Send,
};

function lastSeen(d: Date | string | null): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function CustomerDirectory({
  initialQuery,
  initialResult,
  initialError,
  subCities,
  canTakeBriefs,
}: {
  initialQuery: string;
  initialResult: CustomerSearchResult | null;
  initialError: string | null;
  subCities: CallCenterSubCity[];
  /** Advisors read the directory but never file intake — see createFindMeBrief. */
  canTakeBriefs: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<CustomerSearchResult | null>(initialResult);
  const [message, setMessage] = useState<string | null>(initialError);
  // The query the CURRENT result belongs to, so the no-match panel can never
  // prefill a brief with something the agent has since retyped.
  const [searched, setSearched] = useState(initialQuery);
  const [pending, startTransition] = useTransition();

  const run = (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    startTransition(async () => {
      const res = await searchCustomers(q);
      // Keep the URL in step so the lookup is linkable and survives a refresh —
      // this is also the target the hub's search box navigates to from any queue.
      router.replace(`/admin/call-center/customers?q=${encodeURIComponent(q)}`, { scroll: false });
      setSearched(q);
      if (res.error) { setResult(null); setMessage(res.error.message); return; }
      setMessage(null);
      setResult(res.data);
    });
  };

  const rows = result?.rows ?? [];
  const searchedSomething = searched.trim().length > 0;
  const noMatch = !!result && rows.length === 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <Users className="h-5 w-5 text-primary" /> Customers
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Look a caller up before you start — by the number they&rsquo;re ringing from, their
          Telegram handle, or their name.
        </p>
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); run(query); }}
        className="rounded-xl ring-1 ring-foreground/10 bg-card p-4 space-y-3"
      >
        <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1 space-y-1">
            <label htmlFor="customer-lookup" className="text-xs font-medium text-muted-foreground">
              Phone, WhatsApp, Telegram or name
            </label>
            <Input
              id="customer-lookup"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="09XXXXXXXX · +251… · @handle · Abebe"
              className="h-9"
              autoComplete="off"
              autoFocus
            />
          </div>
          <Button type="submit" disabled={pending || !query.trim()}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Look up
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Any format the public site accepts works — 09…, +251…, or the bare nine digits.
        </p>
        {message && <p className="text-xs text-destructive">{message}</p>}
      </form>

      {!searchedSomething && !message && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-14 text-center">
          <UserSearch className="h-8 w-8 text-muted-foreground/60" />
          <p className="text-sm font-medium text-foreground">Start with the number on your handset</p>
          <p className="max-w-md text-xs text-muted-foreground">
            If we&rsquo;ve spoken to them before — on any listing — their whole history comes back,
            and you confirm what we already know instead of re-interviewing them.
          </p>
        </div>
      )}

      {result && (
        <>
          <Interpretation result={result} pending={pending} />

          {rows.length > 0 && (
            <div className="overflow-hidden rounded-xl ring-1 ring-foreground/10 bg-card">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow className="hover:bg-transparent border-border">
                    <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Customer</TableHead>
                    <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Reachable on</TableHead>
                    <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Cases</TableHead>
                    <TableHead className="h-10 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Last contact</TableHead>
                    <TableHead className="h-10" />
                  </TableRow>
                </TableHeader>
                <TableBody className={pending ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
                  {rows.map((r) => (
                    <ResultRow key={r.identity_id} row={r} onOpen={() => router.push(`/admin/call-center/customers/${r.identity_id}`)} />
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {result.truncated && (
            <p className="text-xs text-muted-foreground">
              Showing the {rows.length} most recently active matches — add more of the number, or
              the full name, to narrow it.
            </p>
          )}

          {noMatch && (
            <NoMatch
              query={searched}
              scopeLimited={result.scope_limited}
              subCities={subCities}
              canTakeBriefs={canTakeBriefs}
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * How the query was read. The commonest failure of a lookup is silent — the agent
 * types something that isn't a resolvable number, gets nothing, and concludes the
 * caller is new. Naming the key we actually searched for turns a wrong conclusion
 * into a correctable one.
 */
function Interpretation({ result, pending }: { result: CustomerSearchResult; pending: boolean }) {
  const { interpreted } = result;
  const parts: string[] = [];
  if (interpreted.phone_keys.length) parts.push(`phone ${interpreted.phone_keys.join(', ')}`);
  if (interpreted.telegram_handles.length) parts.push(`Telegram @${interpreted.telegram_handles.join(', @')}`);
  if (interpreted.digit_fragment) parts.push(`numbers containing ${interpreted.digit_fragment}`);
  if (interpreted.name_term) parts.push(`name “${interpreted.name_term}”`);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <p className="text-xs text-muted-foreground">
        {pending ? 'Searching…' : parts.length ? <>Searched {parts.join(' · ')}</> : 'Nothing in that was usable as a phone number, handle or name.'}
      </p>
      {result.scope_limited && (
        <Badge variant="outline" className="gap-1 font-medium bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400">
          <EyeOff className="h-3 w-3" /> Matches outside your cities were withheld
        </Badge>
      )}
    </div>
  );
}

function ResultRow({ row, onOpen }: { row: CustomerSearchRow; onOpen: () => void }) {
  return (
    <TableRow
      role="link"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); }
      }}
      className="cursor-pointer border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <TableCell className="py-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 shrink-0 rounded-lg bg-muted flex items-center justify-center text-primary">
            <Users className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">{row.display_name}</p>
            <p className="text-xs text-muted-foreground">
              {row.has_profile ? 'Has an account' : 'No account yet'}
            </p>
          </div>
        </div>
      </TableCell>
      <TableCell className="py-3">
        {row.contacts.length === 0 ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {row.contacts.map((c, i) => {
              const Icon = CHANNEL_ICON[c.channel] ?? Phone;
              return (
                <span key={`${c.channel}-${i}`} className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  <Icon className="h-3 w-3 shrink-0" />
                  <span className="font-mono">{c.masked}</span>
                </span>
              );
            })}
          </div>
        )}
      </TableCell>
      <TableCell className="py-3">
        <span className="text-sm text-foreground tabular-nums">
          {row.live_lead_count} live
        </span>
        <span className="text-xs text-muted-foreground"> · {row.lead_count} total</span>
      </TableCell>
      <TableCell className="py-3">
        <span className="text-sm text-muted-foreground">{lastSeen(row.last_interaction_at)}</span>
      </TableCell>
      <TableCell className="py-3">
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </TableCell>
    </TableRow>
  );
}

function NoMatch({
  query,
  scopeLimited,
  subCities,
  canTakeBriefs,
}: {
  query: string;
  scopeLimited: boolean;
  subCities: CallCenterSubCity[];
  canTakeBriefs: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center">
        <UserSearch className="mx-auto h-8 w-8 text-muted-foreground/60" />
        <p className="mt-2 text-sm font-medium text-foreground">No customer on record</p>
        <p className="mx-auto mt-1 max-w-lg text-xs text-muted-foreground">
          {scopeLimited
            ? 'Somebody matching this exists outside the cities you cover, so their history isn’t yours to open. Escalate rather than starting a second record for them.'
            : 'Nobody has contacted us on these details before — on any listing.'}
        </p>
      </div>

      {canTakeBriefs && !scopeLimited && (
        <>
          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              They&rsquo;re on the phone now. If what they want isn&rsquo;t something they&rsquo;ve
              found on a listing, take it as a find-me brief — that creates their record, puts the
              work in the Find Me queue, and means the next agent they speak to already knows them.
            </p>
          </div>
          <FindMeBriefPanel initialContact={query} subCities={subCities} />
        </>
      )}

      {canTakeBriefs && scopeLimited && (
        <p className="text-xs text-muted-foreground">
          A find-me brief isn&rsquo;t offered here: filing one would create a second record for a
          customer who already has one in another city.
        </p>
      )}

      {!canTakeBriefs && (
        <p className="text-xs text-muted-foreground">
          Find-me briefs are taken by the call center — ask an intake agent to record this one.
        </p>
      )}

      <p className="text-xs text-muted-foreground">
        Already worked a case for them? Open it from{' '}
        <Link href="/admin/leads" className="underline underline-offset-2 hover:text-foreground">Leads</Link>{' '}
        or the{' '}
        <Link href="/admin/call-center" className="underline underline-offset-2 hover:text-foreground">Call Requests</Link>{' '}
        queue — their record is created the moment you capture a contact detail there.
      </p>
    </div>
  );
}
