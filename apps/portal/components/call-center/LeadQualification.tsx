'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { qualifyLead, amendLeadQualification, updateCustomerPreferences, type LeadForQualification, type CallCenterSubCity } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { FindMeBridgePanel } from '@/components/call-center/FindMeBridgePanel';
import { AdvisorReassignPanel } from '@/components/call-center/AdvisorReassignPanel';
import Link from 'next/link';
import { CheckCircle2, Loader2, History, Users, Save } from 'lucide-react';

export function LeadQualification({
  lead,
  subCities,
  onQualified,
  viewerRole,
}: {
  lead: LeadForQualification;
  subCities?: CallCenterSubCity[];
  onQualified?: () => void;
  /**
   * Phase 2 (advisor) — plan §2.3's "amend, don't re-qualify" decision. The
   * case owner saves through amendLeadQualification (never touches
   * qualified_by_id/qualified_at); every other viewer keeps using qualifyLead
   * exactly as before. Undefined behaves as the pre-Phase-2 call-center caller.
   */
  viewerRole?: string;
}) {
  const router = useRouter();
  const isAdvisor = viewerRole === 'advisor';
  // "Has this case been through Stage 4 at all" — not "is it EXACTLY
  // `qualified` right now". A case an advisor is working is always past that
  // stage (owning_advisor_id is only stamped at qualification), so anchoring
  // on the exact status here used to hide the qualified state the moment the
  // case advanced to availability_confirmed and beyond.
  const isQualified = !['new', 'unlocked', 'contacted'].includes(lead.status);
  const [name, setName] = useState(lead.prospect_name);
  const [moveIn, setMoveIn] = useState(lead.desired_move_in_date ? new Date(lead.desired_move_in_date).toISOString().slice(0, 10) : '');
  const [occupants, setOccupants] = useState(lead.occupant_count != null ? String(lead.occupant_count) : '');
  const [budgetOk, setBudgetOk] = useState(lead.budget_confirmed);
  const [notes, setNotes] = useState(lead.qualification_notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(isQualified);
  const [pending, startTransition] = useTransition();

  // Customer preferences (Phase 3, §2.5) — stable facts about the person,
  // captured here and read everywhere the case is worked afterwards.
  const [preferredChannel, setPreferredChannel] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('');
  const [prefsMsg, setPrefsMsg] = useState<string | null>(null);
  const [prefsPending, startPrefs] = useTransition();

  const savePreferences = () => {
    setPrefsMsg(null);
    startPrefs(async () => {
      const res = await updateCustomerPreferences({
        leadId: lead.id,
        preferredChannel: preferredChannel ? (preferredChannel as 'phone' | 'whatsapp' | 'telegram') : null,
        preferredLanguage: preferredLanguage ? (preferredLanguage as 'en' | 'am') : null,
      });
      setPrefsMsg(res.error ? res.error.message : 'Saved.');
    });
  };

  const save = () => {
    setError(null);
    startTransition(async () => {
      const payload = {
        prospect_name: name,
        desired_move_in_date: moveIn || null,
        occupant_count: occupants ? Number(occupants) : null,
        budget_confirmed: budgetOk,
        qualification_notes: notes || null,
      };
      const res = isAdvisor ? await amendLeadQualification(lead.id, payload) : await qualifyLead(lead.id, payload);
      if (res.error) { setError(res.error.message); return; }
      setDone(true);
      router.refresh();
      onQualified?.();
    });
  };

  return (
    <Card className="bg-card border-border shadow-none max-w-2xl">
      <CardHeader className="pb-3 flex items-center justify-between">
        <CardTitle className="text-base">{isAdvisor ? 'Qualification' : 'Qualification (Stage 4)'}</CardTitle>
        {done && (
          <Badge variant="outline" className="font-medium bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3" /> Qualified
          </Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Carried-forward qualification (Phase 2). Deliberately ABOVE the fields:
            these values came from this customer's earlier case on a DIFFERENT
            listing and nobody has confirmed them here yet, so the operator has to
            know that before reading them. Disappears the moment they save, because
            the values are then this interview's own. Note the budget checkbox is
            never pre-ticked — budget is an assertion against THIS listing's price. */}
        {lead.qualification_carried_over && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2.5">
            <History className="h-4 w-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <p className="text-sm text-amber-800 dark:text-amber-200">
              <span className="font-medium">Returning customer — confirm, don&rsquo;t re-collect.</span>{' '}
              Move-in date and occupants were carried over from their earlier case
              {lead.qualification_source_listing ? <> on <span className="font-medium">{lead.qualification_source_listing}</span></> : null}.
              Check each is still true, then confirm the budget against this listing&rsquo;s price.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-muted-foreground">Tenant name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} className="bg-background border-border" />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-muted-foreground">Tenant phone</label>
            <Input value={lead.prospect_contact} readOnly className="bg-muted/40 border-border font-mono" />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-muted-foreground">Desired move-in date</label>
            <Input type="date" value={moveIn} onChange={(e) => setMoveIn(e.target.value)} className="bg-background border-border" />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-muted-foreground">Number of occupants</label>
            <Input type="number" min={1} value={occupants} onChange={(e) => setOccupants(e.target.value)} className="bg-background border-border" />
          </div>
        </div>

        <label className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/20 px-3 py-2.5 cursor-pointer transition-colors hover:bg-muted/30">
          <input type="checkbox" checked={budgetOk} onChange={(e) => setBudgetOk(e.target.checked)} className="h-4 w-4 accent-primary" />
          <span className="text-sm text-foreground">Confirmed budget matches the listing price</span>
        </label>

        <div className="space-y-1.5">
          <label className="text-sm font-medium text-muted-foreground">Additional questions / notes</label>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="bg-background border-border" />
        </div>

        {/* Case owner (Phase 3b). Qualifying stamps the lead's owning advisor —
            resolved sub-city-first, NOT the agent running this interview — so the
            operator can tell the customer who will be looking after them. Appears
            after the first save; blank until then. Reassign (Phase 3, §2.8) is the
            explicit, reasoned exception to that automatic resolution. */}
        {lead.owning_advisor_name && !isAdvisor && (
          <p className="text-sm text-muted-foreground flex items-center gap-2">
            Case owner: <span className="font-medium text-foreground">{lead.owning_advisor_name}</span>
            <AdvisorReassignPanel leadId={lead.id} currentAdvisorName={lead.owning_advisor_name} />
          </p>
        )}

        {/* Customer preferences (Phase 3, §2.5) — stable facts about the person,
            not this one enquiry. Only offered once an identity exists to attach
            them to (the same gate captureCustomerContact's writes rely on). */}
        {lead.customer_identity_id && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-border bg-muted/20 p-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Prefers to be reached by</label>
              <select
                value={preferredChannel}
                onChange={(e) => setPreferredChannel(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
              >
                <option value="">Not recorded</option>
                <option value="phone">Phone</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="telegram">Telegram</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Speaks</label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
              >
                <option value="">Not recorded</option>
                <option value="en">English</option>
                <option value="am">Amharic</option>
              </select>
            </div>
            <div className="sm:col-span-2 flex items-center gap-3">
              <Button variant="outline" size="sm" onClick={savePreferences} disabled={prefsPending}>
                {prefsPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save preferences
              </Button>
              {prefsMsg && <span className="text-xs text-muted-foreground">{prefsMsg}</span>}
            </div>
          </div>
        )}

        {/* Cross-listing history (Phase 2) — everything this person has done with
            us, on any listing. The link is the only way into the 360 view from the
            qualification flow, which is where an operator most needs it. */}
        {lead.customer_identity_id && (
          <Link
            href={`/admin/call-center/customers/${lead.customer_identity_id}`}
            className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
          >
            <Users className="h-3.5 w-3.5" /> View this customer&rsquo;s full history
          </Link>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            {isAdvisor ? 'Save changes' : isQualified ? 'Update qualification' : 'Qualify lead'}
          </Button>
          {done && (
            <span className="text-sm text-emerald-600 dark:text-emerald-400">
              {isAdvisor ? 'Saved.' : 'Saved — availability verification unlocked.'}
            </span>
          )}
        </div>

        {/* "This isn't it — find me something else" (Phase 3, §2.4) — the Lead
            ⇄ find-me bridge. Not offered on an already-closed/converted case. */}
        {!['converted', 'archived'].includes(lead.status) && (
          <div className="border-t border-border pt-4">
            <FindMeBridgePanel
              leadId={lead.id}
              hasContact={!!lead.prospect_contact}
              listing={{
                property_type: lead.listing.property_type,
                purpose: lead.listing.purpose,
                sub_city_id: lead.listing.sub_city_id,
                sub_city_name: lead.listing.sub_city,
                city_name: lead.listing.city,
                price: lead.listing.price,
              }}
              subCities={subCities ?? []}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
