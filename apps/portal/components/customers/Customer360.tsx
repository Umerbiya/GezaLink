'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { Customer360 as Customer360Data } from '@Gezalink/api/domain/customers';
import { removeCustomerContact } from '@Gezalink/api/actions/customers';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ActivityTimeline } from '@/components/activity/ActivityTimeline';
import { REQUIREMENT_STATUS_LABEL, formatEtb } from '@/components/intake/intake-meta';
import { OFFER_STATE_LABEL } from '@/components/offers/offer-meta';
import { requirementHref } from '@/components/advisor/advisor-meta';
import { CheckCircle2, MessageCircle, Phone, Plus, ShieldAlert, X } from 'lucide-react';
import {
  CLOSE_REASON_LABEL, CUSTOMER_STATUS_LABEL, CUSTOMER_STATUS_VARIANT, SHORTLIST_SOURCE_LABEL, SHORTLIST_STATUS_LABEL,
  customerRequirementSummary, customerTimeline, propertyInteractions, splitRequirements,
} from './customer-meta';
import { AddContactDialog, EditCustomerDialog, MergeCustomerDialog, SetStatusDialog } from './CustomerDialogs';

/**
 * Customer 360 (stage-3.md Phase 3.4, target §19): one person, everything we
 * know — header, active requirements, history, property interactions, showings,
 * offers, activity. Nothing more.
 *
 * Every section reads the one `getCustomer360` result, which the domain layer has
 * already scoped to what this viewer may see; `scope_limited` says so out loud
 * rather than letting a clipped view pass for the whole picture.
 *
 * The action buttons are rendered from `can` (decided on the server from the
 * matrix) — a button shows exactly when the action will be accepted.
 */

export interface Customer360Can {
  update: boolean;
  setStatus: boolean;
  merge: boolean;
}

const fmtDate = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString() : '—');
const fmtWhen = (d: Date | string | null) =>
  d ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Not scheduled';

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <Card className="shadow-none">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          {title}
          {count !== undefined && <span className="text-sm font-normal text-muted-foreground">{count}</span>}
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export function Customer360({ customer, can }: { customer: Customer360Data; can: Customer360Can }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [merging, setMerging] = useState(false);

  const { active, history } = splitRequirements(customer);
  const interactions = propertyInteractions(customer);
  const showings = customer.requirements.flatMap((r) => r.showings.map((s) => ({ ...s, requirementId: r.id })));
  const offers = customer.requirements.flatMap((r) => r.offers.map((o) => ({ ...o, requirementId: r.id })));
  const timeline = customerTimeline(customer);
  const retired = customer.merged_into_id !== null;

  const removeContact = async (id: string) => {
    const res = await removeCustomerContact(id);
    if (!res.error) router.refresh();
  };

  return (
    <div className="space-y-5">
      {retired && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
          This record was merged into another customer.{' '}
          <Link href={`/admin/customers/${customer.merged_into_id}`} className="font-medium underline">Open the kept record</Link>
        </div>
      )}
      {customer.scope_limited && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          You are seeing part of this customer&rsquo;s history — only what falls in your own area. They may have other requirements elsewhere.
        </div>
      )}

      {/* Header */}
      <Card className="shadow-none">
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">{customer.full_name ?? 'Unnamed customer'}</h1>
                <Badge variant={CUSTOMER_STATUS_VARIANT[customer.status] ?? 'secondary'}>{CUSTOMER_STATUS_LABEL[customer.status] ?? customer.status}</Badge>
                {customer.profile && <Badge variant="outline" className="gap-1"><CheckCircle2 className="h-3 w-3" /> Has an account</Badge>}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Customer since {fmtDate(customer.created_at)}
                {customer.preferred_language ? ` · ${customer.preferred_language === 'am' ? 'አማርኛ' : 'English'}` : ''}
                {customer.preferred_channel ? ` · prefers ${customer.preferred_channel}` : ''}
              </p>
              {customer.status === 'blocked' && customer.blocked_reason && (
                <p className="mt-1 text-sm text-destructive">Blocked: {customer.blocked_reason}</p>
              )}
            </div>
            {!retired && (
              <div className="flex flex-wrap gap-2">
                {can.update && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit</Button>}
                {can.update && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" /> Contact</Button>}
                {can.setStatus && <Button size="sm" variant="outline" onClick={() => setStatusOpen(true)}>Set status</Button>}
                {can.merge && <Button size="sm" variant="outline" onClick={() => setMerging(true)}>Merge…</Button>}
              </div>
            )}
          </div>

          <ul className="flex flex-wrap gap-2">
            {customer.contacts.length === 0 && <li className="text-sm text-muted-foreground">No contacts on file.</li>}
            {customer.contacts.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-full border border-border bg-muted/30 py-1 pl-3 pr-2 text-sm">
                {c.kind === 'phone' ? (
                  <a href={`tel:${c.value}`} className="flex items-center gap-1.5 font-medium text-primary hover:underline">
                    <Phone className="h-3.5 w-3.5" /> {c.value}
                  </a>
                ) : (
                  <span className="font-medium">{c.kind === 'telegram' ? `@${c.value}` : c.value}</span>
                )}
                {c.is_whatsapp && <MessageCircle className="h-3.5 w-3.5 text-emerald-600" aria-label="WhatsApp" />}
                {c.is_primary && <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">Primary</Badge>}
                {c.verified && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-label="Verified" />}
                {can.update && !retired && (
                  <button type="button" onClick={() => removeContact(c.id)} className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Remove ${c.value}`}>
                    <X className="h-3 w-3" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {/* Active requirements */}
      <Section title="Active requirements" count={active.length}>
        {active.length === 0 ? <Empty>No live requirements.</Empty> : (
          <div className="grid gap-3 md:grid-cols-2">
            {active.map((r) => (
              <Link key={r.id} href={requirementHref(r.id)} className="block rounded-lg border border-border p-3 transition-colors hover:bg-muted/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{customerRequirementSummary(r)}</span>
                  <Badge variant="outline">{REQUIREMENT_STATUS_LABEL[r.status] ?? r.status}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.current_advisor?.full_name ? `Advisor: ${r.current_advisor.full_name}` : 'No advisor yet'} · last activity {fmtDate(r.last_activity_at)}
                </p>
              </Link>
            ))}
          </div>
        )}
      </Section>

      {/* History */}
      <Section title="Requirement history" count={history.length}>
        {history.length === 0 ? <Empty>No fulfilled or cancelled requirements.</Empty> : (
          <ul className="divide-y divide-border">
            {history.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <Link href={requirementHref(r.id)} className="font-medium text-primary hover:underline">{customerRequirementSummary(r)}</Link>
                <span className="text-muted-foreground">
                  {REQUIREMENT_STATUS_LABEL[r.status] ?? r.status}
                  {r.close_reason ? ` · ${CLOSE_REASON_LABEL[r.close_reason] ?? r.close_reason}` : ''}
                  {r.closed_at ? ` · ${fmtDate(r.closed_at)}` : ''}
                </span>
                {r.close_note && <p className="w-full text-xs text-muted-foreground">{r.close_note}</p>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Property interactions" count={interactions.length}>
          {interactions.length === 0 ? <Empty>No listings shortlisted yet.</Empty> : (
            <ul className="divide-y divide-border">
              {interactions.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0">
                    <Link href={`/admin/listings/${s.listing.id}`} className="block truncate font-medium text-primary hover:underline">{s.listing.title}</Link>
                    <span className="text-xs text-muted-foreground">{SHORTLIST_SOURCE_LABEL[s.source] ?? s.source}{s.listing.sub_city ? ` · ${s.listing.sub_city}` : ''}</span>
                  </span>
                  <Badge variant={s.status === 'interested' ? 'default' : 'outline'}>{SHORTLIST_STATUS_LABEL[s.status] ?? s.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Showings" count={showings.length}>
          {showings.length === 0 ? <Empty>No showings booked.</Empty> : (
            <ul className="divide-y divide-border">
              {showings.map((s) => (
                <li key={s.id} className="py-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <Link href={`/admin/showings/${s.id}`} className="truncate font-medium text-primary hover:underline">{s.listing.title}</Link>
                    <Badge variant="outline" className="capitalize">{(s.outcome ?? s.status ?? '—').replace(/_/g, ' ')}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {fmtWhen(s.scheduled_at)}{s.executor_name ? ` · ${s.executed_by_name ? 'run by' : 'with'} ${s.executed_by_name ?? s.executor_name}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <Section title="Offers" count={offers.length}>
        {offers.length === 0 ? <Empty>No offers.</Empty> : (
          <ul className="divide-y divide-border">
            {offers.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0">
                  <Link href={`/admin/offers/${o.id}`} className="block truncate font-medium text-primary hover:underline">{o.listing.title}</Link>
                  <span className="text-xs text-muted-foreground">{formatEtb(o.current_amount)}{o.current_amount !== o.initial_amount ? ` (opened at ${formatEtb(o.initial_amount)})` : ''}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {o.ghost && <Badge variant="destructive">Gone quiet</Badge>}
                  <Badge variant="outline">{OFFER_STATE_LABEL[o.status ?? ''] ?? o.status ?? '—'}</Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Activity" count={timeline.length}>
        <ActivityTimeline entries={timeline} empty="No calls, messages or notes yet." />
      </Section>

      {can.update && <EditCustomerDialog key={`e${customer.full_name}`} customer={customer} open={editing} onOpenChange={setEditing} />}
      {can.update && <AddContactDialog customerId={customer.id} open={adding} onOpenChange={setAdding} canMerge={can.merge} />}
      {can.setStatus && <SetStatusDialog customer={customer} open={statusOpen} onOpenChange={setStatusOpen} />}
      {can.merge && <MergeCustomerDialog customer={customer} open={merging} onOpenChange={setMerging} />}
    </div>
  );
}
