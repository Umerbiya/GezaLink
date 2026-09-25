'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { convertInteractionToFindMeBrief, type CallCenterSubCity } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { PROPERTY_TYPE_OPTIONS, type PropertyTypeValue } from '@/components/call-center/QueueScopeFilter';
import { cn } from '@/lib/utils';
import { Search, Loader2, AlertCircle } from 'lucide-react';

/**
 * "This isn't it — find me something else" (Phase 3 — docs/callcenter/
 * sep_25_implementationplan.md §2.4, §5 Phase 3 scope item 1).
 *
 * One action, shared by the attempt-detail and lead-workflow screens: the
 * customer rang about ONE listing but wants something different. Rather than
 * overwriting the Lead's own fields with a second, divergable copy of facts
 * the Listing already owns, this converts the interaction into the third
 * intake channel — a find-me brief — seeded from the listing they rang about
 * so the agent edits a starting point instead of typing from scratch.
 */

interface ListingSeed {
  property_type: string;
  purpose: string;
  sub_city_id: string;
  sub_city_name: string;
  city_name: string;
  price: string;
}

function seedTypes(propertyType: string): PropertyTypeValue[] {
  return PROPERTY_TYPE_OPTIONS.some((o) => o.value === propertyType) ? [propertyType as PropertyTypeValue] : [];
}

export function FindMeBridgePanel({
  attemptId,
  leadId,
  hasContact,
  listing,
  subCities,
}: {
  attemptId?: string;
  leadId?: string;
  /** Whether this interaction already has a phone/WhatsApp/identity to ring back. */
  hasContact: boolean;
  listing: ListingSeed;
  subCities: CallCenterSubCity[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [purpose, setPurpose] = useState<'rent' | 'sale' | ''>(listing.purpose === 'rent' || listing.purpose === 'sale' ? listing.purpose : '');
  const [types, setTypes] = useState<PropertyTypeValue[]>(seedTypes(listing.property_type));
  const [subCityId, setSubCityId] = useState(listing.sub_city_id);
  const [budgetMin, setBudgetMin] = useState('');
  const [budgetMax, setBudgetMax] = useState(listing.price ? String(Math.round(Number(listing.price))) : '');
  const [bedrooms, setBedrooms] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const toggleType = (v: PropertyTypeValue) =>
    setTypes((prev) => (prev.includes(v) ? prev.filter((t) => t !== v) : [...prev, v]));

  const num = (v: string): number | null => {
    const n = Number(v.replace(/[^\d.]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const res = await convertInteractionToFindMeBrief({
        attemptId, leadId,
        purpose: purpose || null,
        propertyTypes: types,
        subCityId: subCityId || null,
        budgetMin: num(budgetMin),
        budgetMax: num(budgetMax),
        bedroomsMin: num(bedrooms),
        notes,
      });
      if (res.error || !res.data) { setError(res.error?.message ?? 'Could not convert this to a brief.'); return; }
      setOpen(false);
      router.push(`/admin/call-center/requests/${res.data.requestId}`);
    });
  };

  return (
    <>
      <Button
        variant="outline"
        className="w-full"
        disabled={!hasContact}
        title={hasContact ? undefined : 'Record how to reach this customer first'}
        onClick={() => { setError(null); setOpen(true); }}
      >
        <Search className="h-4 w-4" /> This isn&rsquo;t it — find me something else
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle>Convert to a find-me brief</DialogTitle>
            <DialogDescription>
              {leadId
                ? 'Closes this case as "requirements changed" and files what they actually want instead.'
                : 'Files what they actually want as a standing brief. This contact request is left open, untouched.'}
              {' '}Starting point is &ldquo;{listing.city_name} · {listing.sub_city_name}&rdquo; — edit freely.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Renting or buying">
                <div className="flex items-center gap-1 rounded-lg border border-border p-1">
                  {(['rent', 'sale'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPurpose((cur) => (cur === p ? '' : p))}
                      className={cn(
                        'flex-1 rounded px-3 py-1 text-xs font-medium capitalize transition-colors',
                        purpose === p ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {p === 'sale' ? 'Buying' : 'Renting'}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Sub-city">
                <select
                  value={subCityId}
                  onChange={(e) => setSubCityId(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                >
                  <option value="">No preference stated</option>
                  {subCities.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} · {s.city}</option>
                  ))}
                </select>
              </Field>
              <Field label="Budget from (ETB)">
                <Input value={budgetMin} onChange={(e) => setBudgetMin(e.target.value)} inputMode="numeric" placeholder="—" className="h-9 bg-card border-border" />
              </Field>
              <Field label="Budget to (ETB)">
                <Input value={budgetMax} onChange={(e) => setBudgetMax(e.target.value)} inputMode="numeric" placeholder="—" className="h-9 bg-card border-border" />
              </Field>
              <Field label="Bedrooms (minimum)">
                <Input value={bedrooms} onChange={(e) => setBedrooms(e.target.value)} inputMode="numeric" placeholder="—" className="h-9 bg-card border-border" />
              </Field>
            </div>
            <div className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Property type — any they&rsquo;d accept</span>
              <div className="flex flex-wrap gap-1.5">
                {PROPERTY_TYPE_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => toggleType(o.value)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      types.includes(o.value)
                        ? 'border-primary/30 bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">What they actually want</label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="In their own words." className="bg-card border-border" />
            </div>
            {error && (
              <p className="flex items-start gap-1.5 text-xs text-destructive">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={submit} disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} File brief
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
