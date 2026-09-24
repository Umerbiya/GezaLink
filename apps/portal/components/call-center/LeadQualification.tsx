'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { qualifyLead, type LeadForQualification } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';
import { CheckCircle2, Loader2, History, Users } from 'lucide-react';

export function LeadQualification({ lead, onQualified }: { lead: LeadForQualification; onQualified?: () => void }) {
  const router = useRouter();
  const isQualified = lead.status === 'qualified';
  const [name, setName] = useState(lead.prospect_name);
  const [moveIn, setMoveIn] = useState(lead.desired_move_in_date ? new Date(lead.desired_move_in_date).toISOString().slice(0, 10) : '');
  const [occupants, setOccupants] = useState(lead.occupant_count != null ? String(lead.occupant_count) : '');
  const [budgetOk, setBudgetOk] = useState(lead.budget_confirmed);
  const [notes, setNotes] = useState(lead.qualification_notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(isQualified);
  const [pending, startTransition] = useTransition();

  const save = () => {
    setError(null);
    startTransition(async () => {
      const res = await qualifyLead(lead.id, {
        prospect_name: name,
        desired_move_in_date: moveIn || null,
        occupant_count: occupants ? Number(occupants) : null,
        budget_confirmed: budgetOk,
        qualification_notes: notes || null,
      });
      if (res.error) { setError(res.error.message); return; }
      setDone(true);
      router.refresh();
      onQualified?.();
    });
  };

  return (
    <Card className="bg-card border-border shadow-none max-w-2xl">
      <CardHeader className="pb-3 flex items-center justify-between">
        <CardTitle className="text-base">Qualification (Stage 4)</CardTitle>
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
            after the first save; blank until then. */}
        {lead.owning_advisor_name && (
          <p className="text-sm text-muted-foreground">
            Case owner: <span className="font-medium text-foreground">{lead.owning_advisor_name}</span>
          </p>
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
            {isQualified ? 'Update qualification' : 'Qualify lead'}
          </Button>
          {done && <span className="text-sm text-emerald-600 dark:text-emerald-400">Saved — availability verification unlocked.</span>}
        </div>
      </CardContent>
    </Card>
  );
}
