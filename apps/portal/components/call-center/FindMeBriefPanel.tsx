'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createFindMeBrief, type CallCenterSubCity } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PROPERTY_TYPE_OPTIONS, type PropertyTypeValue } from '@/components/call-center/QueueScopeFilter';
import { cn } from '@/lib/utils';
import { Search, Loader2, AlertCircle } from 'lucide-react';

/**
 * Take a find-me brief over the phone (Phase 1 — docs/callcenter/
 * sep_25_implementationplan.md, Phase 1 scope item 4).
 *
 * The no-match half of customer lookup. A caller we have no record of, wanting
 * something we haven't listed, is exactly a find-me brief — the third intake
 * channel, which until now had only CUSTOMER-side entry points (the portal form
 * and mobile's create_find_me_request RPC), so an agent on the line with that
 * person had nothing to do but hang up.
 *
 * WHAT IT COLLECTS, AND WHY NOT MORE. Only the requirement — what they want and
 * where — because that is what PropertyRequest's typed columns already hold and
 * what the Find Me queue is worked from. Qualification (move-in date, occupants,
 * budget confirmed) belongs to the LEAD this brief becomes when an agent matches
 * it to a listing, and collecting it twice would put the same facts in two places
 * that can disagree. The two fields here that look like qualification —
 * move-in-from and occupants — are on PropertyRequest already, precisely because
 * they appear in no search filter and seed the matched lead directly.
 *
 * EVERY FIELD IS OPTIONAL except a way to ring them back. A customer may brief us
 * with as little as "somewhere in Bole under 30k"; refusing a partial brief
 * because a form wanted six fields would lose the customer the channel exists to
 * catch. The server enforces the one real rule: a contact detail, plus something
 * — anything — to act on.
 */

/** Split what the agent typed into the lookup box across the right field. */
function seedFromQuery(raw: string): { phone: string; telegram: string; name: string } {
  const q = raw.trim();
  if (!q) return { phone: '', telegram: '', name: '' };
  if (q.startsWith('@')) return { phone: '', telegram: q, name: '' };
  // Mostly digits (allowing +, spaces, dashes) reads as a number; anything else
  // was a name search, and a name is what it should come back as.
  if (/^[+\d][\d\s\-().]*$/.test(q)) return { phone: q, telegram: '', name: '' };
  return { phone: '', telegram: '', name: q };
}

export function FindMeBriefPanel({
  initialContact,
  subCities,
}: {
  initialContact: string;
  subCities: CallCenterSubCity[];
}) {
  const router = useRouter();
  const seed = seedFromQuery(initialContact);

  const [name, setName] = useState(seed.name);
  const [phone, setPhone] = useState(seed.phone);
  const [whatsapp, setWhatsapp] = useState('');
  const [telegram, setTelegram] = useState(seed.telegram);
  const [purpose, setPurpose] = useState<'rent' | 'sale' | ''>('');
  const [types, setTypes] = useState<PropertyTypeValue[]>([]);
  const [subCityId, setSubCityId] = useState('');
  const [budgetMin, setBudgetMin] = useState('');
  const [budgetMax, setBudgetMax] = useState('');
  const [bedrooms, setBedrooms] = useState('');
  const [moveInFrom, setMoveInFrom] = useState('');
  const [occupants, setOccupants] = useState('');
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
      const res = await createFindMeBrief({
        name, phone, whatsapp, telegram,
        purpose: purpose || null,
        propertyTypes: types,
        subCityId: subCityId || null,
        budgetMin: num(budgetMin),
        budgetMax: num(budgetMax),
        bedroomsMin: num(bedrooms),
        moveInFrom: moveInFrom || null,
        occupantCount: num(occupants),
        notes,
      });
      if (res.error || !res.data) { setError(res.error?.message ?? 'Could not record the brief.'); return; }
      // Straight to the brief, whether it was just created or was already open —
      // in both cases the next thing the agent does is work it with the customer
      // still on the line.
      router.push(`/admin/call-center/requests/${res.data.requestId}`);
    });
  };

  return (
    <div className="rounded-xl ring-1 ring-foreground/10 bg-card p-4 space-y-5">
      <div>
        <p className="text-sm font-medium text-foreground flex items-center gap-2">
          <Search className="h-4 w-4 text-primary" /> Take a find-me brief
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Record what they&rsquo;re after and how to reach them. Everything else is optional —
          a partial brief is workable, a lost caller isn&rsquo;t.
        </p>
      </div>

      <Section title="Who they are" hint="At least one way to ring them back is required.">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="As they give it" className="h-9" />
        </Field>
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09XXXXXXXX or +251…" className="h-9" />
        </Field>
        <Field label="WhatsApp">
          <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="09XXXXXXXX" className="h-9" />
        </Field>
        <Field label="Telegram">
          <Input value={telegram} onChange={(e) => setTelegram(e.target.value)} placeholder="@handle or phone" className="h-9" />
        </Field>
      </Section>

      <Section title="What they're looking for">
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
          <Input value={budgetMin} onChange={(e) => setBudgetMin(e.target.value)} inputMode="numeric" placeholder="—" className="h-9" />
        </Field>
        <Field label="Budget to (ETB)">
          <Input value={budgetMax} onChange={(e) => setBudgetMax(e.target.value)} inputMode="numeric" placeholder="—" className="h-9" />
        </Field>
        <Field label="Bedrooms (minimum)">
          <Input value={bedrooms} onChange={(e) => setBedrooms(e.target.value)} inputMode="numeric" placeholder="—" className="h-9" />
        </Field>
        <Field label="Move in from">
          <Input type="date" value={moveInFrom} onChange={(e) => setMoveInFrom(e.target.value)} className="h-9" />
        </Field>
        <Field label="People moving in">
          <Input value={occupants} onChange={(e) => setOccupants(e.target.value)} inputMode="numeric" placeholder="—" className="h-9" />
        </Field>
        <div className="sm:col-span-2 space-y-1">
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
      </Section>

      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">Their own words</label>
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder="Anything the fields above can't hold — &ldquo;near the school on Bole Road&rdquo;, &ldquo;must take a dog&rdquo;, &ldquo;moving from Hawassa in two months&rdquo;."
        />
      </div>

      {error && (
        <p className="flex items-start gap-1.5 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-3">
        <span className="text-xs text-muted-foreground">Files into the Find Me queue in your cities.</span>
        <Button onClick={submit} disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Record brief
        </Button>
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2.5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
    </div>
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
