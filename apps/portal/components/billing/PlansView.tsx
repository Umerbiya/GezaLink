'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import type { Plan } from '@Gezalink/api/modules/billing';
import { updatePlanAction } from '@Gezalink/api/modules/billing/actions';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { billingErrorText } from '@/lib/billing';
import { BADGE_WORDING, planDraft, planPatchFromDraft, planTermsComplete, type PlanDraft } from '@/lib/plans';
import { cn } from '@/lib/utils';

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

function PlanCard({ plan, canEdit }: { plan: Plan; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<PlanDraft>(() => planDraft(plan));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof PlanDraft>(key: K, value: PlanDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setSaved(false);
  };
  const complete = planTermsComplete(draft);

  const save = () => {
    setError(null);
    const built = planPatchFromDraft(draft);
    if ('error' in built) {
      setError(billingErrorText(built.error));
      return;
    }
    startTransition(async () => {
      const res = await updatePlanAction({ id: plan.id, patch: built.patch });
      if (res.error) {
        setError(billingErrorText(res.error));
        return;
      }
      setSaved(true);
      router.refresh();
    });
  };

  const off = !canEdit || pending;
  const toggleTypes = (t: 'individual' | 'agency') =>
    set('allowed_account_types', draft.allowed_account_types.includes(t) ? draft.allowed_account_types.filter((x) => x !== t) : [...draft.allowed_account_types, t]);

  return (
    <Card data-plan={plan.code}>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            {plan.name_en}
            <span className="text-xs font-normal text-muted-foreground">({plan.code})</span>
          </CardTitle>
          <p className="text-xs text-muted-foreground">{plan.badge ? BADGE_WORDING[plan.badge] : 'No status badge.'}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch
            checked={draft.is_active}
            disabled={off || (!draft.is_active && !complete)}
            onCheckedChange={(v) => set('is_active', v)}
            aria-label={`${plan.name_en}: on sale`}
            title={!complete && !draft.is_active ? 'Fill in the quota, the credits and the longest listing first' : undefined}
          />
          {draft.is_active ? 'On sale' : 'Off'}
        </label>
      </CardHeader>

      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label="Name (English)">
          <Input value={draft.name_en} onChange={(e) => set('name_en', e.target.value)} disabled={off} maxLength={60} />
        </Field>
        <Field label="Name (Amharic)">
          <Input value={draft.name_am} onChange={(e) => set('name_am', e.target.value)} disabled={off} maxLength={60} />
        </Field>

        <Field label="Listings included" hint="Live listings a subscriber can have at once. Empty is TBD.">
          <Input inputMode="numeric" value={draft.listing_quota} onChange={(e) => set('listing_quota', e.target.value)} disabled={off} placeholder="TBD" />
        </Field>
        <Field label="Longest listing (days)" hint="A listing under this plan renews with the billing period. Empty is TBD.">
          <Input inputMode="numeric" value={draft.max_listing_duration_days} onChange={(e) => set('max_listing_duration_days', e.target.value)} disabled={off} placeholder="TBD" />
        </Field>

        <div className="space-y-1 sm:col-span-2">
          <span className="text-xs font-medium text-muted-foreground">Boost credits each month</span>
          <div className="grid grid-cols-3 gap-3">
            {(['premium', 'featured', 'refresh'] as const).map((k) => (
              <Field key={k} label={k.charAt(0).toUpperCase() + k.slice(1)}>
                <Input inputMode="numeric" value={draft[k]} onChange={(e) => set(k, e.target.value)} disabled={off} placeholder="TBD" />
              </Field>
            ))}
          </div>
          <span className="block text-xs text-muted-foreground">Unused credits expire at the end of the period. All three empty is TBD.</span>
        </div>

        <div className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">Who can buy it</span>
          <div className="flex gap-4 text-sm">
            {(['individual', 'agency'] as const).map((t) => (
              <label key={t} className="flex items-center gap-2">
                <input type="checkbox" checked={draft.allowed_account_types.includes(t)} onChange={() => toggleTypes(t)} disabled={off} />
                {t === 'individual' ? 'Individuals' : 'Agencies'}
              </label>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">Also includes</span>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.analytics} onChange={(e) => set('analytics', e.target.checked)} disabled={off} /> Analytics
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.priority_support} onChange={(e) => set('priority_support', e.target.checked)} disabled={off} /> Priority support
            </label>
          </div>
        </div>
        <Field label="Order on the page" hint="Lower numbers come first.">
          <Input inputMode="numeric" value={draft.sort_order} onChange={(e) => set('sort_order', e.target.value)} disabled={off} className="w-28" />
        </Field>
      </CardContent>

      <CardFooter className="flex items-center justify-between gap-3">
        <div className="min-h-5 text-sm">
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : saved ? (
            <p className="text-emerald-700 dark:text-emerald-300">Saved.</p>
          ) : !complete ? (
            <Badge variant="muted">Terms are TBD: not for sale yet</Badge>
          ) : null}
        </div>
        {canEdit ? (
          <Button type="button" onClick={save} disabled={pending} className={cn(pending && 'opacity-80')}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            Save plan
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}

export function PlansView({ plans, canEdit }: { plans: Plan[]; canEdit: boolean }) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        A plan gives a listing quota, monthly boost credits and a status badge. What it costs is set in the Catalog, as a monthly and a yearly price.
        A plan cannot go on sale while any of its terms is TBD.
        {canEdit ? '' : ' You can read the plans but only an administrator can change them.'}
      </p>
      <div className="grid gap-6 xl:grid-cols-2">
        {plans.map((p) => (
          <PlanCard key={p.id} plan={p} canEdit={canEdit} />
        ))}
      </div>
    </div>
  );
}
