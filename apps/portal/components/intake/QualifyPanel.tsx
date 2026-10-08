'use client';

import React, { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getAssignmentCandidates, qualifyRequirement } from '@Gezalink/api/actions/requirements';
import { updateCustomer } from '@Gezalink/api/actions/customers';
import { logActivity } from '@Gezalink/api/actions/advisor';
import type { RequirementDetail } from '@Gezalink/api/domain/requirements';
import type { CandidateAdvisor } from '@Gezalink/api/domain/assignment';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, CheckCircle2, Loader2, PhoneIncoming, UserX } from 'lucide-react';
import {
  RequirementCriteriaFields, criteriaFromDraft, draftFromCriteria, type CriteriaDraft, type SubCityOption,
} from './RequirementCriteriaFields';
import { describeError, REQUIREMENT_STATUS_LABEL, summarizeRequirement } from './intake-meta';

/**
 * Qualify a requirement and hand it to an advisor (stage-3.md Phase 3.2).
 * Rendered inside the requirement workspace for `new`/`qualifying`; once the
 * requirement is `active` it collapses to the read-only view intake has from
 * then on (Phase 2.1's matrix: intake can log an inbound call, nothing else).
 *
 * **The advisor defaults to the resolver's pick.** `getAssignmentCandidates`
 * returns both the list and `suggestedAdvisorId`, which is
 * `resolve_requirement_advisor`'s own answer — what `qualifyRequirement` would
 * assign if the caller named nobody. Leaving the picker on the suggestion sends
 * *no* `advisorId` at all, so the server's pick stands; choosing someone else
 * sends their id and a mandatory note, because "resolver by default, override
 * with a reason" is only auditable if the reason is on the record.
 *
 * **Two commits, visible.** `qualifyRequirement` persists the qualification
 * before it looks for an advisor. If none is available the call errors but the
 * work is saved — so this panel refreshes on that error too, and the
 * requirement shows up flagged "No advisor available" rather than looking
 * untouched.
 */
export function QualifyPanel({
  requirement,
  subCities,
}: {
  requirement: RequirementDetail;
  subCities: SubCityOption[];
}) {
  const router = useRouter();
  // `can.qualify` already means "the matrix allows it AND the brief is still in
  // intake's hands" (`domain/requirements.ts#RequirementDetail.can`).
  const editable = requirement.can.qualify;

  const [name, setName] = useState(requirement.customer.fullName ?? '');
  const [language, setLanguage] = useState(requirement.customer.preferredLanguage ?? '');
  const [channel, setChannel] = useState(requirement.customer.preferredChannel ?? '');
  const [draft, setDraft] = useState<CriteriaDraft>(draftFromCriteria(requirement.criteria));

  const [candidates, setCandidates] = useState<CandidateAdvisor[] | null>(null);
  const [suggested, setSuggested] = useState<string | null>(null);
  const [advisorId, setAdvisorId] = useState('');
  const [overrideNote, setOverrideNote] = useState('');
  const [candidatesError, setCandidatesError] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!editable || !requirement.can.assign) return;
    let cancelled = false;
    (async () => {
      const res = await getAssignmentCandidates(requirement.id);
      if (cancelled) return;
      if (res.error || !res.data) { setCandidatesError(describeError(res.error)); return; }
      setCandidates(res.data.candidates);
      setSuggested(res.data.suggestedAdvisorId);
      setAdvisorId(res.data.suggestedAdvisorId ?? '');
    })();
    return () => { cancelled = true; };
  }, [editable, requirement.id, requirement.can.assign]);

  const overriding = advisorId !== '' && advisorId !== (suggested ?? '');
  const canSubmit = !pending && name.trim().length > 0 && !!draft.purpose && (!overriding || overrideNote.trim().length > 0);

  const submit = () => {
    setError(null);
    setDone(null);
    start(async () => {
      // The name and preferences are the customer's, not the brief's — a separate
      // write, and the one `_transition_requirement` refuses `active` without
      // (`customer_name_required`). Only sent when something changed.
      const patch: Parameters<typeof updateCustomer>[1] = {};
      if (name.trim() !== (requirement.customer.fullName ?? '')) patch.fullName = name.trim();
      if (language !== (requirement.customer.preferredLanguage ?? '')) patch.preferredLanguage = (language || null) as never;
      if (channel !== (requirement.customer.preferredChannel ?? '')) patch.preferredChannel = (channel || null) as never;
      if (Object.keys(patch).length > 0) {
        const saved = await updateCustomer(requirement.customer.id, patch);
        if (saved.error) { setError(describeError(saved.error)); return; }
      }

      const res = await qualifyRequirement(requirement.id, {
        criteria: criteriaFromDraft(draft),
        advisorId: overriding ? advisorId : null,
        note: overriding ? overrideNote.trim() : null,
      });
      if (res.error || !res.data) {
        setError(describeError(res.error));
        // The qualification may have been saved even though the handover wasn't.
        router.refresh();
        return;
      }
      const chosen = candidates?.find((c) => c.id === res.data.advisorId);
      setDone(chosen?.fullName ?? 'the advisor');
      router.refresh();
    });
  };

  // ── Read-only: it has left intake's hands ────────────────────────────────
  if (!editable) {
    return <ReadOnlyBrief requirement={requirement} />;
  }

  return (
    <Card className="max-w-3xl border-border bg-card shadow-none">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base">Qualify &amp; assign</CardTitle>
        <Badge variant="outline">{REQUIREMENT_STATUS_LABEL[requirement.status] ?? requirement.status}</Badge>
      </CardHeader>
      <CardContent className="space-y-6">
        {requirement.awaitingAdvisor && (
          <div className="flex items-start gap-2.5 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2.5">
            <UserX className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            <p className="text-sm text-red-800 dark:text-red-200">
              <span className="font-medium">Qualified, but no advisor was available.</span> The answers below are saved. Pick an advisor and assign, or try again once someone is free.
            </p>
          </div>
        )}

        {requirement.shortlist.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Started from: {requirement.shortlist.map((s) => s.title).join(', ')}
          </p>
        )}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-foreground">The customer</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-sm font-medium text-muted-foreground">Name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} disabled={pending} className="bg-background border-border" placeholder="Required — the advisor needs to know who to call" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-sm font-medium text-muted-foreground">Contacts</label>
              <p className="font-mono text-sm text-foreground">
                {requirement.customer.contacts.length
                  ? requirement.customer.contacts.map((c) => `${c.value}${c.isWhatsapp ? ' (WhatsApp)' : ''}`).join(' · ')
                  : 'No contacts on file'}
              </p>
              <Link href={`/admin/customers/${requirement.customer.id}`} className="text-xs text-primary hover:underline">Open the customer</Link>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Prefers to be reached by</label>
              <select value={channel} onChange={(e) => setChannel(e.target.value)} disabled={pending} className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground">
                <option value="">Not recorded</option>
                <option value="phone">Phone</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="telegram">Telegram</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Speaks</label>
              <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={pending} className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground">
                <option value="">Not recorded</option>
                <option value="en">English</option>
                <option value="am">Amharic</option>
              </select>
            </div>
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-foreground">What they want</h3>
          <RequirementCriteriaFields value={draft} onChange={setDraft} subCities={subCities} disabled={pending || !requirement.can.updateCriteria} />
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Advisor</h3>
          {candidatesError && <p className="text-sm text-destructive">{candidatesError}</p>}
          {candidates === null && !candidatesError && requirement.can.assign && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Finding advisors…</p>
          )}
          {candidates && candidates.length === 0 && (
            <p className="text-sm text-muted-foreground">No advisor is available right now. You can still qualify — it will wait in the inbox flagged “No advisor available”.</p>
          )}
          {candidates && candidates.length > 0 && (
            <div className="space-y-3">
              <select value={advisorId} onChange={(e) => setAdvisorId(e.target.value)} disabled={pending} className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground">
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName ?? 'Unnamed advisor'} — {c.tierLabel} · {c.load} live{c.id === suggested ? ' · suggested' : ''}
                  </option>
                ))}
              </select>
              {overriding ? (
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Why not the suggested advisor? (required)</label>
                  <Textarea value={overrideNote} onChange={(e) => setOverrideNote(e.target.value)} rows={2} disabled={pending} className="bg-background" placeholder="e.g. Customer asked for Almaz, who showed them the last place" />
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">The suggested advisor serves this area and has the lightest load.</p>
              )}
            </div>
          )}
        </section>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </div>
        )}
        {done && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2.5 text-sm text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" /> Qualified and assigned to {done}.
            <Link href="/admin/intake" className="ml-auto text-primary hover:underline">Back to the inbox</Link>
          </div>
        )}

        {!done && (
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={submit} disabled={!canSubmit}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {requirement.awaitingAdvisor ? 'Assign advisor' : 'Qualify & assign'}
            </Button>
            {!draft.purpose && <span className="text-xs text-muted-foreground">Say whether they want to rent or buy first.</span>}
            {draft.purpose && !name.trim() && <span className="text-xs text-muted-foreground">Add the customer’s name first.</span>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * What intake sees once the brief has an owner: the summary, the advisor, and the
 * one write they still have — noting an inbound call, which tells the advisor the
 * customer rang (`activity.log`'s intake cell). No criteria edits, no showings, no
 * offers: those are the advisor's from here.
 */
function ReadOnlyBrief({ requirement }: { requirement: RequirementDetail }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [logged, setLogged] = useState(false);
  const [pending, start] = useTransition();

  const c = requirement.criteria;
  const log = () => {
    setError(null);
    setLogged(false);
    start(async () => {
      const res = await logActivity({
        type: 'call',
        direction: 'inbound',
        disposition: 'connected',
        body: note.trim(),
        requirementId: requirement.id,
      });
      if (res.error) { setError(describeError(res.error)); return; }
      setNote('');
      setLogged(true);
    });
  };

  return (
    <Card className="max-w-3xl border-border bg-card shadow-none">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base">Brief</CardTitle>
        <Badge variant="outline">{REQUIREMENT_STATUS_LABEL[requirement.status] ?? requirement.status}</Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm font-medium text-foreground">
          {summarizeRequirement({ purpose: c.purpose, propertyTypes: c.propertyTypes, subCity: c.subCity, budgetMax: c.budgetMax, bedroomsMin: c.bedroomsMin })}
        </p>
        <p className="text-sm text-muted-foreground">
          {requirement.currentAdvisor
            ? <>Handled by <span className="font-medium text-foreground">{requirement.currentAdvisor.fullName ?? 'an advisor'}</span>. It’s read-only for intake now.</>
            : 'No advisor.'}
        </p>
        {c.notes && <p className="text-sm text-foreground">{c.notes}</p>}

        {requirement.can.logActivity && !requirement.closed && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <PhoneIncoming className="h-4 w-4" /> Customer rang back?
            </p>
            <p className="text-xs text-muted-foreground">Log what they said — the advisor is notified.</p>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} disabled={pending} className="bg-background" placeholder="e.g. Wants to move the viewing to Saturday" />
            {error && <p className="text-sm text-destructive">{error}</p>}
            {logged && <p className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" /> Logged — the advisor has been told.</p>}
            <Button size="sm" onClick={log} disabled={pending || !note.trim()}>
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Log inbound call
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
