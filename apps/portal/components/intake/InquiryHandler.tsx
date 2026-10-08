'use client';

import React, { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { searchCustomers, getCustomer360 } from '@Gezalink/api/actions/customers';
import { linkInquiry, markInquiryUnreachable, markInquirySpam } from '@Gezalink/api/actions/inquiries';
import { createRequirement } from '@Gezalink/api/actions/requirements';
import { logActivity } from '@Gezalink/api/actions/advisor';
import type { InquiryDetail } from '@Gezalink/api/domain/inquiries';
import type { Customer360Requirement, CustomerSearchHit, CustomerSearchInterpretation } from '@Gezalink/api/domain/customers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { BackButton } from '@/components/ui/back-button';
import { CallOutcomeBar } from '@/components/activity/CallOutcomeBar';
import { listingMediaUrl, cn } from '@/lib/utils';
import {
  AlertTriangle, CheckCircle2, Loader2, Search, ShieldAlert, UserPlus, UserCheck, PhoneOff, Ban, Repeat, MapPin,
} from 'lucide-react';
import {
  RequirementCriteriaFields, EMPTY_CRITERIA_DRAFT, criteriaFromDraft, type CriteriaDraft, type SubCityOption,
} from './RequirementCriteriaFields';
import {
  CHANNEL_LABEL, REQUIREMENT_STATUS_LABEL, SLA_CLASSES, SLA_LABEL,
  describeError, describeInterpretation, formatEtb, labelFor, PROPERTY_TYPE_OPTIONS, PURPOSE_OPTIONS, relativeAge, summarizeRequirement,
} from './intake-meta';

/**
 * Handle one inquiry (stage-3.md Phase 3.2, `/admin/intake/inquiries/[id]`).
 *
 * Left: what we know — the channel, the listing, the customer's own words, how
 * old it is. Right: three steps in the order an agent does them — identify the
 * person, say what they want, finish. A single "Link" button commits the first
 * two together (`linkInquiry`), so the inquiry can never be left half-resolved:
 * `ck_inquiry_linked` needs customer and requirement or neither.
 *
 * What is deliberately NOT here: assigning an advisor. That is `Qualify`, on the
 * requirement this screen lands the agent on — qualifying needs the customer's
 * name and a purpose, which an agent is rarely holding the moment the call
 * starts, and splitting it keeps "who is this" from blocking on "who handles it".
 */

type Pick =
  | { kind: 'none' }
  | { kind: 'new' } // find-or-create from the contact typed below
  | { kind: 'existing'; customer: { id: string; name: string | null } };

type Target = { kind: 'attach'; requirementId: string } | { kind: 'create' };

const OPEN_STATUSES = ['new', 'qualifying', 'active', 'paused'];
const INTAKE_STATUSES = ['new', 'qualifying'];

function seedFromListing(listing: NonNullable<InquiryDetail['listing']>): CriteriaDraft {
  return {
    ...EMPTY_CRITERIA_DRAFT,
    purpose: listing.purpose,
    propertyTypes: [listing.propertyType],
    subCityId: listing.subCityId,
    budgetMax: String(Math.round(Number(listing.price))),
  };
}

export function InquiryHandler({
  inquiry,
  subCities,
  initialSearch,
  canAttachToAdvisorOwned,
}: {
  inquiry: InquiryDetail;
  subCities: SubCityOption[];
  /**
   * The search for the contact the inquiry carries, run by the page before it
   * renders: "do we already know this person" is the first thing the agent needs,
   * so it is answered up front rather than after a click.
   */
  initialSearch: { hits: CustomerSearchHit[]; interpreted: CustomerSearchInterpretation } | null;
  /**
   * Intake may only change a requirement while it is `new`/`qualifying`
   * (`shortlist.write`'s intake cell). Once an advisor owns it, attaching a
   * listing is theirs — offering the option to intake would just be a button
   * that fails.
   */
  canAttachToAdvisorOwned: boolean;
}) {
  const router = useRouter();
  const handled = inquiry.handled;

  const [pick, setPick] = useState<Pick>(
    inquiry.customer ? { kind: 'existing', customer: { id: inquiry.customer.id, name: inquiry.customer.fullName } } : { kind: 'none' },
  );

  // ── Identify ──────────────────────────────────────────────────────────────
  const [query, setQuery] = useState(inquiry.contact ?? inquiry.contactName ?? '');
  const [hits, setHits] = useState<CustomerSearchHit[] | null>(initialSearch?.hits ?? null);
  const [interpreted, setInterpreted] = useState<string | null>(initialSearch ? describeInterpretation(initialSearch.interpreted) : null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const [newPhone, setNewPhone] = useState(inquiry.contact ?? '');
  const [newName, setNewName] = useState(inquiry.contactName ?? '');

  const runSearch = () => {
    setSearchError(null);
    startSearch(async () => {
      const res = await searchCustomers(query);
      if (res.error || !res.data) { setHits(null); setSearchError(describeError(res.error)); return; }
      setHits(res.data.hits);
      setInterpreted(describeInterpretation(res.data.interpreted));
    });
  };

  // ── Their live requirements ───────────────────────────────────────────────
  const [reqs, setReqs] = useState<Customer360Requirement[] | null>(null);
  const [reqsError, setReqsError] = useState<string | null>(null);
  const [target, setTarget] = useState<Target>({ kind: 'create' });
  const customerId = pick.kind === 'existing' ? pick.customer.id : null;

  // Changing who the customer is clears everything that was loaded for the last
  // one. Done here, in the event, not in the effect that reloads: an effect that
  // resets state is a render that is already stale.
  const choose = (next: Pick) => {
    setPick(next);
    setReqs(null);
    setReqsError(null);
    setTarget({ kind: 'create' });
  };

  useEffect(() => {
    if (!customerId) return;
    let cancelled = false;
    (async () => {
      const res = await getCustomer360(customerId);
      if (cancelled) return;
      if (res.error || !res.data) { setReqsError(describeError(res.error)); return; }
      const live = res.data.requirements.filter((r) => OPEN_STATUSES.includes(r.status));
      setReqs(live);
      // Default to the most recent one the agent may actually attach to; a
      // matching purpose is the tiebreak, mirroring the server's own D5 rule.
      const attachable = live.filter((r) => canAttachToAdvisorOwned || INTAKE_STATUSES.includes(r.status) || !inquiry.listing);
      const matching = attachable.find((r) => !inquiry.listing || !r.purpose || r.purpose === inquiry.listing.purpose);
      setTarget(matching ? { kind: 'attach', requirementId: matching.id } : { kind: 'create' });
    })();
    return () => { cancelled = true; };
  }, [customerId, canAttachToAdvisorOwned, inquiry.listing]);

  // ── The new requirement's criteria ────────────────────────────────────────
  const [draft, setDraft] = useState<CriteriaDraft>(inquiry.listing ? seedFromListing(inquiry.listing) : EMPTY_CRITERIA_DRAFT);

  // ── Commit ────────────────────────────────────────────────────────────────
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // A requirement created on a first attempt whose link then failed. Reused on
  // retry so a second click doesn't leave the customer with two identical briefs.
  const [createdRequirementId, setCreatedRequirementId] = useState<string | null>(null);

  // A brand-new customer on a listing inquiry gets the requirement the server
  // seeds from the listing (D5); without a listing, the agent has to say what
  // they want, because there is nothing to seed from.
  const needsCriteria =
    target.kind === 'create' && (pick.kind === 'existing' || !inquiry.listing);

  const canSubmit =
    !handled &&
    !pending &&
    (pick.kind === 'existing' || (pick.kind === 'new' && newPhone.trim().length > 0)) &&
    (reqs !== null || pick.kind !== 'existing' || reqsError !== null);

  const link = () => {
    setError(null);
    start(async () => {
      let requirementId: string | null = null;

      if (pick.kind === 'existing' && target.kind === 'attach') {
        requirementId = target.requirementId;
      } else if (pick.kind === 'existing') {
        requirementId = createdRequirementId;
        if (!requirementId) {
          const created = await createRequirement(pick.customer.id, criteriaFromDraft(draft));
          if (created.error || !created.data) { setError(describeError(created.error)); return; }
          requirementId = created.data.requirementId;
          setCreatedRequirementId(requirementId);
        }
      }

      const who = pick.kind === 'existing' ? { customerId: pick.customer.id } : { phone: newPhone, name: newName };
      const res = await linkInquiry(
        inquiry.id,
        who,
        requirementId
          ? { requirementId }
          : pick.kind === 'new' && !inquiry.listing
            ? { criteria: criteriaFromDraft(draft) }
            : {},
      );
      if (res.error || !res.data) { setError(describeError(res.error)); return; }
      router.push(`/admin/requirements/${res.data.requirementId}`);
    });
  };

  // ── Outcome bar ───────────────────────────────────────────────────────────
  const [closing, setClosing] = useState<'unreachable' | 'spam' | null>(null);
  const [note, setNote] = useState('');
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closePending, startClose] = useTransition();

  const close = () => {
    if (!closing) return;
    setCloseError(null);
    startClose(async () => {
      const res = closing === 'unreachable' ? await markInquiryUnreachable(inquiry.id, note) : await markInquirySpam(inquiry.id, note);
      if (res.error) { setCloseError(describeError(res.error)); return; }
      router.push('/admin/intake');
    });
  };

  const logCall = async (disposition: Parameters<typeof logActivity>[0]['disposition'], body: string) => {
    // An activity hangs off a customer. A guest dial tap has none until the
    // agent picks or creates one, so say so rather than file it nowhere.
    const ctx = inquiry.customer
      ? { inquiryId: inquiry.id }
      : pick.kind === 'existing'
        ? { customerId: pick.customer.id, listingId: inquiry.listing?.id ?? null }
        : null;
    if (!ctx) return { error: 'Pick the customer first, so the call is filed against them.' };
    const res = await logActivity({ type: 'call', direction: 'outbound', disposition, body: body || null, ...ctx });
    return res.error ? { error: describeError(res.error) } : undefined;
  };

  const listing = inquiry.listing;
  const cover = listing?.media[0];

  return (
    <div className="space-y-5">
      <div>
        <BackButton href="/admin/intake" label="Intake" />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {CHANNEL_LABEL[inquiry.channel] ?? 'Inquiry'}
          </h1>
          {!handled && <Badge variant="outline" className={SLA_CLASSES[inquiry.sla]}>{SLA_LABEL[inquiry.sla]}</Badge>}
          <span className="text-sm text-muted-foreground">
            {relativeAge(inquiry.ageMinutes)} ago
            {inquiry.expiresAt && !handled && <> · window closes {new Date(inquiry.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</>}
          </span>
        </div>
      </div>

      {handled && (
        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3.5 py-3">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="text-sm">
            <p className="font-medium text-foreground">
              Already handled — {handled.outcome}
              {handled.byName ? ` by ${handled.byName}` : ' by the system'} · {new Date(handled.at).toLocaleString()}
            </p>
            {handled.note && <p className="mt-0.5 text-muted-foreground">{handled.note}</p>}
            <div className="mt-1.5 flex gap-3">
              {inquiry.requirementId && <Link href={`/admin/requirements/${inquiry.requirementId}`} className="text-primary hover:underline">Open the requirement</Link>}
              {inquiry.customer && <Link href={`/admin/customers/${inquiry.customer.id}`} className="text-primary hover:underline">Open the customer</Link>}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* ── Facts ─────────────────────────────────────────────────────── */}
        <div className="space-y-4">
          {listing ? (
            <Card className="overflow-hidden border-border bg-card shadow-none">
              {cover && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={listingMediaUrl(cover)} alt="" className="h-40 w-full object-cover" />
              )}
              <CardContent className="space-y-1.5 p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">About this listing</p>
                <p className="text-base font-semibold text-foreground">{listing.title}</p>
                <p className="text-sm text-foreground">{formatEtb(listing.price)} · {labelFor(PURPOSE_OPTIONS, listing.purpose)} · {labelFor(PROPERTY_TYPE_OPTIONS, listing.propertyType)}</p>
                <p className="flex items-center gap-1 text-sm text-muted-foreground"><MapPin className="h-3.5 w-3.5" /> {listing.subCity}, {listing.city}</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Badge variant="outline">{listing.isHighValue ? 'Managed' : 'Direct'}</Badge>
                  {listing.brokerName && <span className="text-xs text-muted-foreground">Broker: {listing.brokerName}</span>}
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-dashed border-border bg-card shadow-none">
              <CardContent className="p-4 text-sm text-muted-foreground">Not about a specific listing.</CardContent>
            </Card>
          )}

          <Card className="border-border bg-card shadow-none">
            <CardContent className="space-y-3 p-4 text-sm">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Contact</p>
                {inquiry.contact ? (
                  <a href={`tel:${inquiry.contact}`} className="font-mono text-base text-primary hover:underline">{inquiry.contact}</a>
                ) : (
                  <p className="text-muted-foreground">No number — a guest tapped Contact without leaving one. Ask for it when you reach them.</p>
                )}
                {inquiry.contactName && <p className="text-foreground">{inquiry.contactName}</p>}
              </div>
              {inquiry.message && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Their message</p>
                  <p className="text-foreground">{inquiry.message}</p>
                </div>
              )}
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Who sent it</p>
                <p className="text-foreground">
                  {inquiry.submitter.signedIn ? `Signed in${inquiry.submitter.name ? ` as ${inquiry.submitter.name}` : ''}` : 'Guest (not signed in)'}
                  {inquiry.submitter.deviceTag && <span className="text-muted-foreground"> · device …{inquiry.submitter.deviceTag}</span>}
                </p>
              </div>
            </CardContent>
          </Card>

          {!handled && (
            <CallOutcomeBar
              phone={inquiry.contact}
              name={inquiry.contactName ?? inquiry.customer?.fullName ?? 'Caller'}
              label="Dial & log"
              notePlaceholder="What did they say they want?"
              onLog={logCall}
            />
          )}
        </div>

        {/* ── Resolution ────────────────────────────────────────────────── */}
        {!handled && (
          <div className="space-y-4">
            {/* 1. Identify */}
            <Card className="border-border bg-card shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-base">1 · Who is this?</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {inquiry.customer ? (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 px-3 py-2.5">
                    <p className="flex items-center gap-2 text-sm text-foreground">
                      <UserCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="font-medium">{inquiry.customer.fullName ?? 'Unnamed customer'}</span>
                      <span className="text-muted-foreground">— already identified</span>
                    </p>
                    <Link href={`/admin/customers/${inquiry.customer.id}`} className="text-sm text-primary hover:underline">View</Link>
                  </div>
                ) : (
                  <>
                    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); runSearch(); }}>
                      <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Phone number, name, email or Telegram" className="bg-background border-border" />
                      <Button type="submit" variant="outline" disabled={searching || query.trim().length < 2}>
                        {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Search
                      </Button>
                    </form>
                    {searchError && <p className="text-sm text-destructive">{searchError}</p>}
                    {interpreted && <p className="text-xs text-muted-foreground">{interpreted}</p>}

                    {hits && hits.length === 0 && <p className="text-sm text-muted-foreground">No customer found. Create one below.</p>}
                    {hits && hits.length > 0 && (
                      <ul className="space-y-2">
                        {hits.map((h) => {
                          const selected = pick.kind === 'existing' && pick.customer.id === h.id;
                          return (
                            <li key={h.id}>
                              <button
                                type="button"
                                onClick={() => choose({ kind: 'existing', customer: { id: h.id, name: h.full_name } })}
                                className={cn(
                                  'w-full rounded-lg border px-3 py-2.5 text-left transition-colors',
                                  selected ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-muted/30',
                                )}
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-foreground">{h.full_name ?? 'Unnamed customer'}</span>
                                  {h.live_requirement_count > 0 && (
                                    <Badge variant="outline" className="gap-1 border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-400">
                                      <Repeat className="h-3 w-3" /> {h.live_requirement_count} live requirement{h.live_requirement_count === 1 ? '' : 's'}
                                    </Badge>
                                  )}
                                  {h.status !== 'active' && <Badge variant="outline">{h.status}</Badge>}
                                </div>
                                <p className="mt-0.5 font-mono text-xs text-muted-foreground">{h.contacts.map((c) => c.masked).join(' · ') || 'No contacts'}</p>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    <div className={cn('rounded-lg border px-3 py-3', pick.kind === 'new' ? 'border-primary/50 bg-primary/5' : 'border-border')}>
                      <button type="button" onClick={() => choose({ kind: 'new' })} className="flex w-full items-center gap-2 text-left text-sm font-medium text-foreground">
                        <UserPlus className="h-4 w-4" /> Not them — create a new customer
                      </button>
                      {pick.kind === 'new' && (
                        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <label className="text-sm font-medium text-muted-foreground">Phone</label>
                            <Input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} className="bg-background border-border font-mono" placeholder="09… or +251…" />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-sm font-medium text-muted-foreground">Name (optional now)</label>
                            <Input value={newName} onChange={(e) => setNewName(e.target.value)} className="bg-background border-border" />
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            {/* 2. Requirement */}
            <Card className={cn('border-border bg-card shadow-none', pick.kind === 'none' && 'opacity-60')}>
              <CardHeader className="pb-3"><CardTitle className="text-base">2 · What do they want?</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {pick.kind === 'none' && <p className="text-sm text-muted-foreground">Pick or create the customer first.</p>}

                {pick.kind === 'existing' && reqs === null && !reqsError && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading their requirements…</p>
                )}
                {reqsError && <p className="text-sm text-destructive">{reqsError}</p>}

                {pick.kind === 'existing' && reqs && (
                  <div className="space-y-2">
                    {reqs.map((r) => {
                      const attachable = canAttachToAdvisorOwned || INTAKE_STATUSES.includes(r.status) || !inquiry.listing;
                      const selected = target.kind === 'attach' && target.requirementId === r.id;
                      return (
                        <label
                          key={r.id}
                          className={cn(
                            'flex items-start gap-3 rounded-lg border px-3 py-2.5',
                            attachable ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
                            selected ? 'border-primary/50 bg-primary/5' : 'border-border',
                          )}
                        >
                          <input type="radio" name="target" className="mt-1 accent-primary" disabled={!attachable} checked={selected} onChange={() => setTarget({ kind: 'attach', requirementId: r.id })} />
                          <span className="min-w-0 text-sm">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-foreground">
                                {summarizeRequirement({ purpose: r.purpose, propertyTypes: r.property_types, subCity: r.primary_sub_city, budgetMax: r.budget_max, bedroomsMin: r.bedrooms_min })}
                              </span>
                              <Badge variant="outline">{REQUIREMENT_STATUS_LABEL[r.status] ?? r.status}</Badge>
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {r.current_advisor ? `Advisor: ${r.current_advisor.full_name ?? 'unnamed'}` : 'No advisor yet'}
                              {!attachable && ' · owned by an advisor — they attach new properties to it. Create a separate requirement, or ask them.'}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                    <label className={cn('flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5', target.kind === 'create' ? 'border-primary/50 bg-primary/5' : 'border-border')}>
                      <input type="radio" name="target" className="accent-primary" checked={target.kind === 'create'} onChange={() => setTarget({ kind: 'create' })} />
                      <span className="text-sm font-medium text-foreground">A different need — create a new requirement</span>
                    </label>
                  </div>
                )}

                {pick.kind === 'new' && inquiry.listing && (
                  <p className="text-sm text-muted-foreground">
                    A new requirement will be created from this listing — {labelFor(PURPOSE_OPTIONS, inquiry.listing.purpose).toLowerCase()}, {labelFor(PROPERTY_TYPE_OPTIONS, inquiry.listing.propertyType).toLowerCase()}, {inquiry.listing.subCity} — and the listing added to its shortlist. You can refine it when you qualify.
                  </p>
                )}

                {needsCriteria && pick.kind !== 'none' && (
                  <div className="space-y-3">
                    {inquiry.listing && <p className="text-xs text-muted-foreground">Prefilled from the listing — change anything the customer says differently.</p>}
                    {!inquiry.listing && pick.kind === 'new' && <p className="text-xs text-muted-foreground">This contact isn’t about a listing, so say what they want. Rough is fine — qualifying comes next.</p>}
                    <RequirementCriteriaFields value={draft} onChange={setDraft} subCities={subCities} disabled={pending} />
                  </div>
                )}
              </CardContent>
            </Card>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
              </div>
            )}

            {/* 3. Finish */}
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={link} disabled={!canSubmit}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Link &amp; continue to requirement
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => { setClosing('unreachable'); setNote(''); setCloseError(null); }}>
                <PhoneOff className="h-4 w-4" /> Unreachable
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => { setClosing('spam'); setNote(''); setCloseError(null); }}>
                <Ban className="h-4 w-4" /> Spam
              </Button>
            </div>

            {closing && (
              <Card className="border-border bg-muted/20 shadow-none">
                <CardContent className="space-y-3 p-4">
                  <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <ShieldAlert className="h-4 w-4" />
                    {closing === 'unreachable' ? 'Mark unreachable — what did you try?' : 'Mark as spam — what was it?'}
                  </p>
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="bg-background" placeholder={closing === 'unreachable' ? 'e.g. Rang three times, no answer; WhatsApp unread' : 'e.g. Reseller asking for commission'} />
                  {closeError && <p className="text-sm text-destructive">{closeError}</p>}
                  <div className="flex gap-2">
                    <Button size="sm" disabled={closePending || !note.trim()} onClick={close}>
                      {closePending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Confirm
                    </Button>
                    <Button size="sm" variant="ghost" disabled={closePending} onClick={() => setClosing(null)}>Cancel</Button>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
