'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { updateRequirementCriteria } from '@Gezalink/api/actions/requirements';
import type { RequirementDetail } from '@Gezalink/api/domain/requirements';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { QualifyPanel } from '@/components/intake/QualifyPanel';
import {
  RequirementCriteriaFields, criteriaFromDraft, draftFromCriteria, type CriteriaDraft, type SubCityOption,
} from '@/components/intake/RequirementCriteriaFields';
import { describeError, formatEtb, labelFor, PROPERTY_TYPE_OPTIONS, PURPOSE_OPTIONS } from '@/components/intake/intake-meta';
import { Loader2, Pencil } from 'lucide-react';

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right text-foreground">{v ?? '—'}</dd>
    </div>
  );
}

function CriteriaEditor({ detail, subCities, onDone }: { detail: RequirementDetail; subCities: SubCityOption[]; onDone: () => void }) {
  const router = useRouter();
  const [draft, setDraft] = useState<CriteriaDraft>(draftFromCriteria(detail.criteria));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = () => {
    setError(null);
    start(async () => {
      const res = await updateRequirementCriteria(detail.id, criteriaFromDraft(draft), note.trim() || null);
      if (res.error) { setError(describeError(res.error)); return; }
      onDone();
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <RequirementCriteriaFields value={draft} onChange={setDraft} subCities={subCities} disabled={pending} />
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="bg-card border-border" placeholder="What changed, and why? (optional)" />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" onClick={save} disabled={pending}>{pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save criteria</Button>
        <Button size="sm" variant="ghost" onClick={onDone} disabled={pending}>Cancel</Button>
      </div>
    </div>
  );
}

/**
 * Overview tab. While the brief is `new`/`qualifying` the intake agent works it
 * through `QualifyPanel` (criteria, name, advisor, "Qualify & assign"). Once it is
 * active the criteria are read-only except for whoever the matrix lets amend them
 * (`can.updateCriteria` — the owning advisor), via the same form.
 */
export function OverviewTab({ detail, subCities }: { detail: RequirementDetail; subCities: SubCityOption[] }) {
  const [editing, setEditing] = useState(false);
  const c = detail.criteria;

  if (detail.can.qualify) {
    return <QualifyPanel requirement={detail} subCities={subCities} />;
  }

  return (
    <Card className="max-w-3xl shadow-none">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-base">What they are looking for</CardTitle>
        {detail.can.updateCriteria && !editing && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
        )}
      </CardHeader>
      <CardContent>
        {editing ? (
          <CriteriaEditor detail={detail} subCities={subCities} onDone={() => setEditing(false)} />
        ) : (
          <dl className="divide-y divide-border">
            <Row k="Looking to" v={labelFor(PURPOSE_OPTIONS, c.purpose)} />
            <Row k="Property types" v={c.propertyTypes.length ? c.propertyTypes.map((t) => labelFor(PROPERTY_TYPE_OPTIONS, t)).join(', ') : null} />
            <Row k="Area" v={c.subCity} />
            <Row k="Budget" v={c.budgetMin || c.budgetMax ? `${c.budgetMin ? formatEtb(c.budgetMin) : '—'} to ${c.budgetMax ? formatEtb(c.budgetMax) : '—'}` : null} />
            <Row k="Bedrooms (min)" v={c.bedroomsMin} />
            <Row k="Move in" v={c.moveInFrom ? `${c.moveInFrom}${c.moveInTo ? ` to ${c.moveInTo}` : ''}` : null} />
            <Row k="Occupants" v={c.occupantCount} />
            <Row k="Notes" v={c.notes ? <span className="whitespace-pre-wrap">{c.notes}</span> : null} />
          </dl>
        )}
        {!detail.can.updateCriteria && !editing && detail.status !== 'new' && detail.status !== 'qualifying' && (
          <p className="mt-3 text-xs text-muted-foreground">Only the owning advisor can change these once the requirement is active.</p>
        )}
      </CardContent>
    </Card>
  );
}
