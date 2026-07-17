'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { qualifyLead, type LeadForQualification } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';

export function LeadQualification({ lead }: { lead: LeadForQualification }) {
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
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/dashboard/call-center">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground"><ArrowLeft className="h-5 w-5" /></Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Qualify lead</h1>
          <p className="text-sm text-muted-foreground">
            {lead.listing.title} · {lead.listing.city} · {lead.listing.sub_city} · {formatETB(lead.listing.price)}
          </p>
        </div>
        {done && (
          <Badge variant="outline" className="ml-auto font-medium bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3" /> Qualified
          </Badge>
        )}
      </div>

      <Card className="bg-card border-border shadow-none max-w-2xl">
        <CardHeader className="pb-3"><CardTitle className="text-base">Qualification (Stage 4)</CardTitle></CardHeader>
        <CardContent className="space-y-4">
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
    </div>
  );
}
