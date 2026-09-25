import React from 'react';
import Link from 'next/link';
import type { CustomerCaseSummary } from '@Gezalink/api';
import { describeClosure, type LeadClosureReason } from '@Gezalink/api/lead-closure';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { BackButton } from '@/components/ui/back-button';
import {
  Users, Phone, MessageCircle, Send, Building2, History,
  FileText, PhoneCall, Headset, EyeOff, UserCheck, Search,
} from 'lucide-react';

/**
 * Customer-360 (Phase 2 — third-order review §17 Phase 2; first audit C1.3).
 *
 * The one screen that answers "who is this person, across listings". Everything
 * else in the call-center surface is scoped to a single listing by design; this is
 * deliberately the exception, because the customer relationship is not
 * listing-scoped even though every Lead is.
 *
 * Read-only on purpose. Nothing here mutates: the cases are worked on their own
 * screens, and a cross-listing edit surface would be a second write path into the
 * same rows — the exact hazard the audits' state-machine findings are about.
 */

const CHANNEL_META: Record<string, { icon: React.ElementType; label: string }> = {
  phone: { icon: Phone, label: 'Phone' },
  whatsapp: { icon: MessageCircle, label: 'WhatsApp' },
  telegram: { icon: Send, label: 'Telegram' },
};

/** Terminal states read as closed; everything else is live work. */
const CLOSED_LEAD = ['converted', 'archived'];

function relative(d: Date | string): string {
  return new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

const LANGUAGE_LABELS: Record<string, string> = { en: 'English', am: 'Amharic' };

export function CustomerCaseView({ summary }: { summary: CustomerCaseSummary }) {
  const {
    profile, contact_points, leads, offers, contact_attempts, property_requests, scope_limited,
    preferred_channel, preferred_language,
  } = summary;
  const liveLeads = leads.filter((l) => !CLOSED_LEAD.includes(l.status));
  // Distinct listings is the number that actually matters here — it is the
  // cross-listing reach this whole phase exists to make visible.
  const listingCount = new Set([
    ...leads.map((l) => l.listing.id),
    ...offers.map((o) => o.listing.id),
    ...contact_attempts.map((a) => a.listing.id),
  ]).size;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackButton href="/admin/call-center" label="Back to call center" />
        <div className="flex items-start gap-3">
          <div className="h-11 w-11 rounded-lg bg-muted flex items-center justify-center text-primary shrink-0">
            <Users className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground truncate">
              {profile?.full_name ?? 'Guest customer'}
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {listingCount === 1 ? '1 listing' : `${listingCount} listings`} ·{' '}
              {liveLeads.length} live {liveLeads.length === 1 ? 'case' : 'cases'} · {leads.length} total
            </p>
          </div>
          {/* Phase 6 — every call, callback and on-behalf action on this
              customer, not just the cases above. */}
          <Link
            href={`/admin/call-center/interactions?customer=${summary.identity_id}&customerLabel=${encodeURIComponent(profile?.full_name ?? 'Guest customer')}`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground hover:bg-muted"
          >
            <History className="h-3.5 w-3.5" /> Interaction history
          </Link>
        </div>
      </div>

      {/* A guest identity is not a lesser record — it is the pre-signup half of the
          same person, and saying so prevents an operator reading "Guest" as
          "unknown, start over". */}
      {!profile && (
        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
          <UserCheck className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            No account yet — this customer is known only by the contact details below. If they
            register with one of these numbers, their account links to this same history
            automatically.
          </p>
        </div>
      )}

      {/* Truthful partial-view banner. An agent who cannot see a customer's other
          cities must know the picture is incomplete, or they will conclude the
          customer has no other history and re-qualify from scratch. */}
      {scope_limited && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2.5">
          <EyeOff className="h-4 w-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <p className="text-sm text-amber-800 dark:text-amber-200">
            <span className="font-medium">Partial view.</span> This customer also has activity in
            cities you aren&rsquo;t assigned to. Ask a supervisor if you need the full picture.
          </p>
        </div>
      )}

      <Card className="shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium text-muted-foreground">Contact details</CardTitle>
          <CardDescription className="text-xs">
            How this customer has reached us. Matching is best-effort — confirm identity on the call.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(preferred_channel || preferred_language) && (
            <p className="text-xs text-muted-foreground">
              {preferred_channel && <>Prefers <span className="font-medium text-foreground capitalize">{preferred_channel}</span></>}
              {preferred_channel && preferred_language && ' · '}
              {preferred_language && <>Speaks <span className="font-medium text-foreground">{LANGUAGE_LABELS[preferred_language] ?? preferred_language}</span></>}
            </p>
          )}
          {contact_points.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              None captured yet. Record a phone, WhatsApp or Telegram on the attempt or lead.
            </p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {contact_points.map((c) => {
                const meta = CHANNEL_META[c.channel] ?? { icon: Phone, label: c.channel };
                const Icon = meta.icon;
                return (
                  <li
                    key={`${c.channel}:${c.value}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2.5 py-1.5"
                  >
                    <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground">{meta.label}</span>
                    <span className="text-sm font-mono text-foreground">{c.value}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
            <FileText className="h-4 w-4" /> Cases ({leads.length})
          </CardTitle>
          <CardDescription className="text-xs">
            One case per listing — that is by design. The customer is one person; each listing is its
            own negotiation.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {leads.length === 0 ? (
            <p className="text-sm text-muted-foreground">No cases yet.</p>
          ) : (
            leads.map((l) => (
              <Link
                key={l.id}
                href={`/admin/leads/${l.id}`}
                className="flex items-start justify-between gap-3 rounded-lg border border-border px-3 py-2.5 transition-colors hover:bg-muted/40"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium text-foreground truncate flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    {l.listing.title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {l.listing.sub_city} · opened {relative(l.created_at)}
                    {l.owning_advisor_name ? (
                      <span className="inline-flex items-center gap-1 ml-1">
                        · <Headset className="h-3 w-3" /> {l.owning_advisor_name}
                      </span>
                    ) : null}
                  </p>
                  {/* Why a past case died (Phase 5). This view is read precisely to
                      answer "what happened with this customer before" — a column of
                      `archived` badges with no reasons answers it worst of all. */}
                  {l.closure_reason && (
                    <p className="text-xs text-muted-foreground">
                      {describeClosure(l.closure_reason as LeadClosureReason, l.closure_note)}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <Badge variant="outline" className="font-medium">{l.status.replace(/_/g, ' ')}</Badge>
                  {l.source === 'offer' && (
                    <span className="text-[11px] text-muted-foreground">from offer</span>
                  )}
                  {l.qualification_carried_over && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                      <History className="h-3 w-3" /> carried over
                    </span>
                  )}
                </div>
              </Link>
            ))
          )}
        </CardContent>
      </Card>

      {offers.length > 0 && (
        <Card className="shadow-none">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Offers ({offers.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {offers.map((o) => (
              <div
                key={o.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-border px-3 py-2.5"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium text-foreground truncate">{o.listing.title}</p>
                  <p className="text-xs text-muted-foreground">
                    ETB {o.current_amount} · {relative(o.created_at)}
                    {o.assigned_advisor_name ? ` · ${o.assigned_advisor_name}` : ''}
                  </p>
                </div>
                <Badge variant="outline" className="font-medium shrink-0">
                  {o.status.replace(/_/g, ' ')}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {contact_attempts.length > 0 && (
        <Card className="shadow-none">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <PhoneCall className="h-4 w-4" /> Contact attempts ({contact_attempts.length})
            </CardTitle>
            <CardDescription className="text-xs">
              Every &ldquo;Call GezaLink&rdquo; tap. Several on one listing is normal, not duplication —
              they converge on a single case.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {contact_attempts.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-sm text-foreground truncate">{a.listing.title}</p>
                  <p className="text-xs text-muted-foreground">{relative(a.created_at)}</p>
                </div>
                <Badge variant="outline" className="font-medium shrink-0 text-xs">
                  {a.status}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {property_requests.length > 0 && (
        <Card className="shadow-none">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <Search className="h-4 w-4" /> Property requests ({property_requests.length})
            </CardTitle>
            <CardDescription className="text-xs">
              Briefs this customer asked us to fill. The only rows here with no listing — that is
              the point: they had not found one.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {property_requests.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-sm text-foreground truncate">{r.summary}</p>
                  <p className="text-xs text-muted-foreground">
                    {relative(r.created_at)}
                    {r.sub_city ? ` · ${r.sub_city}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {r.matched_lead_id && (
                    <Link
                      href={`/admin/call-center/lead/${r.matched_lead_id}`}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Lead
                    </Link>
                  )}
                  <Badge variant="outline" className="font-medium text-xs">{r.status}</Badge>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
