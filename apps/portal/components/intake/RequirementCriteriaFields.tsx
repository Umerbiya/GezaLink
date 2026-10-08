'use client';

import React from 'react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { PROPERTY_TYPE_OPTIONS, PURPOSE_OPTIONS } from './intake-meta';
import type { CriteriaDraft } from './criteria-draft';

export {
  EMPTY_CRITERIA_DRAFT,
  criteriaFromDraft,
  draftFromCriteria,
  type CriteriaDraft,
  type CriteriaSource,
} from './criteria-draft';

/**
 * The brief's criteria as a form (stage-3.md Phase 3.2).
 *
 * One component for the three places an agent types what a customer wants: the
 * inquiry handler's "new requirement", the qualify panel, and the call-logging
 * dialog. They share `RequirementCriteriaInput` on the wire, so they share the
 * form — three hand-written copies would each need to remember that an empty
 * budget field means `null` (clear it), not `0`.
 *
 * Strings in, strings out: inputs hold text while the agent types, and
 * `criteriaFromDraft` is the single place that turns text into the typed patch.
 */

export interface SubCityOption {
  id: string;
  name: string;
  city: string;
}

const selectClass =
  'h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground disabled:opacity-60';

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label className="text-sm font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

export function RequirementCriteriaFields({
  value,
  onChange,
  subCities,
  disabled,
}: {
  value: CriteriaDraft;
  onChange: (next: CriteriaDraft) => void;
  subCities: SubCityOption[];
  disabled?: boolean;
}) {
  const set = <K extends keyof CriteriaDraft>(key: K, v: CriteriaDraft[K]) => onChange({ ...value, [key]: v });
  const toggleType = (t: string) =>
    set('propertyTypes', value.propertyTypes.includes(t) ? value.propertyTypes.filter((x) => x !== t) : [...value.propertyTypes, t]);

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Looking to">
        <select value={value.purpose} onChange={(e) => set('purpose', e.target.value)} disabled={disabled} className={selectClass}>
          <option value="">Not said yet</option>
          {PURPOSE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </Field>

      <Field label="Preferred sub-city">
        <select value={value.subCityId} onChange={(e) => set('subCityId', e.target.value)} disabled={disabled} className={selectClass}>
          <option value="">Anywhere</option>
          {subCities.map((s) => (
            <option key={s.id} value={s.id}>{s.name} — {s.city}</option>
          ))}
        </select>
      </Field>

      <Field label="Property types" className="sm:col-span-2">
        <div className="flex flex-wrap gap-2">
          {PROPERTY_TYPE_OPTIONS.map((t) => {
            const on = value.propertyTypes.includes(t.value);
            return (
              <button
                key={t.value}
                type="button"
                disabled={disabled}
                aria-pressed={on}
                onClick={() => toggleType(t.value)}
                className={cn(
                  'h-8 rounded-md border px-3 text-sm transition-colors disabled:opacity-60',
                  on ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </Field>

      <Field label="Budget from (ETB)">
        <Input type="number" min={0} inputMode="numeric" value={value.budgetMin} onChange={(e) => set('budgetMin', e.target.value)} disabled={disabled} className="bg-background border-border" />
      </Field>
      <Field label="Budget up to (ETB)">
        <Input type="number" min={0} inputMode="numeric" value={value.budgetMax} onChange={(e) => set('budgetMax', e.target.value)} disabled={disabled} className="bg-background border-border" />
      </Field>

      <Field label="Bedrooms (at least)">
        <Input type="number" min={0} inputMode="numeric" value={value.bedroomsMin} onChange={(e) => set('bedroomsMin', e.target.value)} disabled={disabled} className="bg-background border-border" />
      </Field>
      <Field label="Number of occupants">
        <Input type="number" min={1} inputMode="numeric" value={value.occupantCount} onChange={(e) => set('occupantCount', e.target.value)} disabled={disabled} className="bg-background border-border" />
      </Field>

      <Field label="Wants to move in from">
        <Input type="date" value={value.moveInFrom} onChange={(e) => set('moveInFrom', e.target.value)} disabled={disabled} className="bg-background border-border" />
      </Field>

      <Field label="Notes" className="sm:col-span-2">
        <Textarea value={value.notes} onChange={(e) => set('notes', e.target.value)} rows={3} disabled={disabled} className="bg-background border-border" placeholder="Anything else they said — pets, floor, parking, who is moving in…" />
      </Field>
    </div>
  );
}
