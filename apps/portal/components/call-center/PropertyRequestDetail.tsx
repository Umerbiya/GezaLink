'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  matchPropertyRequestToLead,
  closePropertyRequest,
  type PropertyRequestDetail as Detail,
} from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { listingMediaUrl } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { BackButton } from '@/components/ui/back-button';
import { ScheduleCallbackPanel } from '@/components/call-center/ScheduleCallbackPanel';
import {
  Search, MapPin, CalendarDays, Users, StickyNote, History, Star,
  CheckCircle2, XCircle, Bookmark, Building2,
} from 'lucide-react';

/**
 * Work one find-me brief (Phase 4): read what the customer asked for, pick the
 * listing that answers it, and open a lead — or close the brief with a reason.
 *
 * The suggestions come from the same buildWhere() predicate the public search
 * uses, run over the requirement's typed columns. That is the concrete payoff of
 * §10's "extract at write time": the agent gets real candidates rather than a
 * paragraph to re-type into a search box.
 */
export function PropertyRequestDetail({ request }: { request: Detail }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');

  const handled = request.status !== 'pending';

  const match = (listingId: string) =>
    startTransition(async () => {
      setError(null);
      const res = await matchPropertyRequestToLead(request.id, listingId);
      if (res.error) { setError(res.error.message); return; }
      // Straight into the qualification screen: the brief is now a real case, and
      // the agent's next action is to confirm what was carried, not to go back to
      // a queue.
      router.push(`/admin/call-center/lead/${res.data!.leadId}`);
    });

  const close = () =>
    startTransition(async () => {
      setError(null);
      const res = await closePropertyRequest(request.id, reason);
      if (res.error) { setError(res.error.message); return; }
      router.push('/admin/call-center/requests');
    });

  return (
    <div className="space-y-6">
      <BackButton href="/admin/call-center/requests" label="Back to property requests" />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <Search className="h-5 w-5 text-primary" /> Property request
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{request.summary}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={request.status === 'pending' ? 'default' : 'secondary'}>{request.status}</Badge>
          <span className="font-mono text-xs text-muted-foreground">{request.tenant_tag}</span>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Already handled — say so plainly instead of offering dead buttons. */}
      {handled && (
        <div className="rounded-xl ring-1 ring-foreground/10 bg-card p-4 text-sm">
          {request.status === 'matched' && request.matched_lead_id ? (
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Matched already.{' '}
              <Link href={`/admin/call-center/lead/${request.matched_lead_id}`} className="font-medium text-primary hover:underline">
                Open the lead
              </Link>
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <XCircle className="h-4 w-4" /> Closed: {request.closed_reason ?? 'no reason recorded'}
            </span>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* ── What they asked for ───────────────────────────────────────────── */}
        <div className="space-y-4 lg:col-span-1">
          <div className="rounded-xl ring-1 ring-foreground/10 bg-card p-4 space-y-3">
            <p className="text-sm font-medium text-foreground">The requirement</p>
            <dl className="space-y-2 text-sm">
              <Row label="Purpose" value={request.requirement.purpose ?? 'Any'} />
              <Row
                label="Property type"
                value={request.requirement.property_types.length ? request.requirement.property_types.join(', ') : 'Any'}
              />
              <Row
                label="Budget"
                value={
                  request.requirement.budget_min == null && request.requirement.budget_max == null
                    ? 'Not stated'
                    : `${request.requirement.budget_min != null ? formatETB(request.requirement.budget_min) : 'Any'} – ${request.requirement.budget_max != null ? formatETB(request.requirement.budget_max) : 'Any'}`
                }
              />
              <Row label="Bedrooms" value={request.requirement.bedrooms_min != null ? `${request.requirement.bedrooms_min}+` : 'Any'} />
              <Row label="Bathrooms" value={request.requirement.bathrooms_min != null ? `${request.requirement.bathrooms_min}+` : 'Any'} />
              <Row
                label="Area"
                value={
                  request.requirement.area_min == null && request.requirement.area_max == null
                    ? 'Any'
                    : `${request.requirement.area_min ?? 'Any'} – ${request.requirement.area_max ?? 'Any'} sqm`
                }
              />
            </dl>
          </div>

          <div className="rounded-xl ring-1 ring-foreground/10 bg-card p-4 space-y-2 text-sm">
            <p className="text-sm font-medium text-foreground">The customer</p>
            <p className="flex items-center gap-2 text-muted-foreground">
              <Users className="h-3.5 w-3.5" />
              {request.prospect_name ?? 'Name not given'}
              {request.occupant_count != null && ` · ${request.occupant_count} occupant${request.occupant_count === 1 ? '' : 's'}`}
            </p>
            <p className="flex items-center gap-2 text-muted-foreground">
              <MapPin className="h-3.5 w-3.5" />
              {request.sub_city ? `${request.sub_city}${request.city ? `, ${request.city}` : ''}` : 'No area given'}
            </p>
            {(request.move_in_from || request.move_in_to) && (
              <p className="flex items-center gap-2 text-muted-foreground">
                <CalendarDays className="h-3.5 w-3.5" />
                {request.move_in_from ? new Date(request.move_in_from).toLocaleDateString() : 'Any'}
                {' – '}
                {request.move_in_to ? new Date(request.move_in_to).toLocaleDateString() : 'Any'}
              </p>
            )}
            {request.saved_search_name && (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Bookmark className="h-3.5 w-3.5" /> From saved search &ldquo;{request.saved_search_name}&rdquo;
              </p>
            )}
            {/* The contact detail is shown because this customer asked US to call
                THEM — unlike the listing owner's number, which stays hidden. */}
            {request.prospect_contact && (
              <p className="text-muted-foreground">Contact: <span className="font-mono">{request.prospect_contact}</span></p>
            )}
            {request.customer_identity_id && request.customer_has_history && (
              <Link
                href={`/admin/call-center/customers/${request.customer_identity_id}`}
                className="inline-flex items-center gap-2 pt-1 text-xs font-medium text-primary hover:underline"
              >
                <History className="h-3.5 w-3.5" /> Returning customer — see their history
              </Link>
            )}
          </div>

          {request.notes && (
            <div className="rounded-xl ring-1 ring-foreground/10 bg-card p-4">
              <p className="mb-1 flex items-center gap-2 text-sm font-medium text-foreground">
                <StickyNote className="h-4 w-4" /> In their words
              </p>
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">{request.notes}</p>
            </div>
          )}

          {/* Phase 4 — while this brief is still open to work; once matched or
              closed the case has moved to a lead or ended. */}
          {!handled && (
            <ScheduleCallbackPanel context={{ kind: 'property_request', propertyRequestId: request.id }} />
          )}

          {!handled && (
            <div className="rounded-xl ring-1 ring-foreground/10 bg-card p-4 space-y-3">
              {!closing ? (
                <Button variant="outline" className="w-full" onClick={() => setClosing(true)} disabled={pending}>
                  <XCircle className="h-4 w-4" /> Close without a match
                </Button>
              ) : (
                <>
                  <p className="text-sm font-medium text-foreground">Why are you closing this?</p>
                  {/* Required: these rows never expire, so an unexplained close
                      leaves no trace of why the customer was dropped. */}
                  <Textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. nothing available in that budget; customer no longer looking"
                    rows={3}
                  />
                  <div className="flex gap-2">
                    <Button variant="destructive" onClick={close} disabled={pending || !reason.trim()}>
                      Close request
                    </Button>
                    <Button variant="ghost" onClick={() => { setClosing(false); setReason(''); }} disabled={pending}>
                      Cancel
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* ── Candidate listings ────────────────────────────────────────────── */}
        <div className="lg:col-span-2">
          <div className="rounded-xl ring-1 ring-foreground/10 bg-card">
            <div className="flex items-center justify-between border-b border-border p-4">
              <p className="text-sm font-medium text-foreground">
                Matching listings{' '}
                <span className="text-muted-foreground">({request.suggested_listings.length})</span>
              </p>
              <Link href="/admin/listings" className="text-xs font-medium text-primary hover:underline">
                Search all listings
              </Link>
            </div>

            {request.suggested_listings.length === 0 ? (
              <div className="flex flex-col items-center gap-2 p-10 text-center">
                <Building2 className="h-8 w-8 text-muted-foreground/60" />
                <p className="text-sm font-medium text-foreground">Nothing matches this brief right now</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Search the full listing catalogue, or close the request with a reason so the customer
                  isn&rsquo;t left waiting silently.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {request.suggested_listings.map((l) => (
                  <li key={l.id} className="flex items-center gap-4 p-4">
                    {l.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={listingMediaUrl(l.thumbnail)}
                        alt=""
                        className="h-14 w-20 shrink-0 rounded-md object-cover"
                      />
                    ) : (
                      <div className="grid h-14 w-20 shrink-0 place-items-center rounded-md bg-muted">
                        <Building2 className="h-5 w-5 text-muted-foreground" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {l.title}
                        {l.is_high_value && <Star className="ml-1 inline h-3 w-3 text-amber-500" aria-label="High value" />}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatETB(l.price)} · {l.property_type} · {l.bedrooms} bed · {l.bathrooms} bath
                      </p>
                      <p className="text-xs text-muted-foreground">{l.sub_city}, {l.city}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Link
                        href={`/admin/listings/${l.id}`}
                        className="text-xs font-medium text-muted-foreground hover:text-foreground"
                      >
                        View
                      </Link>
                      {!handled && (
                        <Button size="sm" onClick={() => match(l.id)} disabled={pending}>
                          Match
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-right text-sm text-foreground">{value}</dd>
    </div>
  );
}
