'use client';

import { Suspense, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { parseSearchFilters } from '@/lib/search-params';
import { Search, Check, X } from 'lucide-react';
import { submitFindMeRequest } from '@Gezalink/api/public/find-me';
import type { SearchFilters } from '@/lib/marketplace-types';

/**
 * "Have us find it for you" (Phase 4 — third-order review §10 / §17 Phase 4).
 *
 * The tenant-facing half of the third intake channel. Saving a search is passive
 * ("tell me when something matching appears"); this is active ("go and look"), and
 * it lands in the call-center queue as a structured brief.
 *
 * WHY THIS IS A FORM AND NOT A CHECKBOX on the saved search. Three of the facts
 * the call center needs to act — how to reach you, when you need to move, and how
 * many people — are not search filters and appear in no filter shape. The filters
 * supply the property requirement; this form supplies the rest. Both are extracted
 * into typed columns at submit time, never parsed out of the filter JSON later.
 */
export function FindMeDialog({
  filters,
  savedSearchId,
  trigger,
}: {
  filters: SearchFilters;
  savedSearchId?: string | null;
  /** Optional custom trigger label; defaults to the standard button copy. */
  trigger?: string;
}) {
  const t = useTranslations('findMe');
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [occupants, setOccupants] = useState('');
  const [moveIn, setMoveIn] = useState('');
  const [notes, setNotes] = useState('');

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const res = await submitFindMeRequest({
        filters,
        // Only a real DB id is worth sending: a guest's saved search lives in
        // localStorage and has no server row to point at.
        savedSearchId: savedSearchId && /^[0-9a-f-]{36}$/i.test(savedSearchId) ? savedSearchId : null,
        name: name.trim() || null,
        phone: phone.trim() || null,
        occupantCount: occupants ? Number(occupants) : null,
        moveInFrom: moveIn || null,
        notes: notes.trim() || null,
        // No deviceId on web: this app has no device-id concept (createContactAttempt
        // is called without one too), so the per-device velocity guard is mobile-only
        // and the IP rate limit is what protects this path.
      });
      if (res.error) { setError(res.error.message); return; }
      setDone(true);
    });

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-muted"
      >
        <Search className="size-4" />
        {trigger ?? t('cta')}
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/40 sm:place-items-center" role="dialog" aria-modal="true">
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-border bg-background p-5 sm:max-w-md sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t('title')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
          </div>
          <button
            type="button"
            aria-label={t('close')}
            onClick={() => { setOpen(false); setDone(false); }}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted"
          >
            <X className="size-4" />
          </button>
        </div>

        {done ? (
          <div className="py-8 text-center">
            <Check className="mx-auto size-10 text-primary" />
            <p className="mt-3 font-medium">{t('successTitle')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('successBody')}</p>
            <button
              type="button"
              onClick={() => { setOpen(false); setDone(false); }}
              className="mt-5 h-10 w-full rounded-md bg-primary text-sm font-medium text-primary-foreground"
            >
              {t('done')}
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <Field label={t('name')}>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
              />
            </Field>
            {/* The one required field: a brief nobody can be rung back about is
                unworkable. */}
            <Field label={t('phone')} required>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel"
                placeholder="09XXXXXXXX"
                className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('occupants')}>
                <input
                  value={occupants}
                  onChange={(e) => setOccupants(e.target.value.replace(/\D/g, ''))}
                  inputMode="numeric"
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                />
              </Field>
              <Field label={t('moveIn')}>
                <input
                  type="date"
                  value={moveIn}
                  onChange={(e) => setMoveIn(e.target.value)}
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                />
              </Field>
            </div>
            <Field label={t('notes')}>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                placeholder={t('notesPlaceholder')}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              />
            </Field>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <button
              type="button"
              onClick={submit}
              disabled={pending || !phone.trim()}
              className="h-10 w-full rounded-md bg-primary text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {pending ? t('submitting') : t('submit')}
            </button>
            <p className="text-center text-xs text-muted-foreground">{t('privacy')}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted-foreground">
        {label}
        {required && <span className="text-destructive"> *</span>}
      </span>
      {children}
    </label>
  );
}

/**
 * Toolbar/empty-state variant: takes the requirement from the CURRENT search
 * instead of a stored one, so the natural moment to ask — having just searched
 * and found nothing — is one click away. Mirrors SaveSearchButton's shape, which
 * reads the same params for the passive counterpart.
 */
function FindMeSearchButtonInner({ trigger }: { trigger?: string }) {
  const searchParams = useSearchParams();
  return <FindMeDialog filters={parseSearchFilters(searchParams)} trigger={trigger} />;
}

export function FindMeSearchButton({ trigger }: { trigger?: string }) {
  return (
    <Suspense fallback={<div className="h-9 w-32 animate-pulse rounded-md bg-muted" />}>
      <FindMeSearchButtonInner trigger={trigger} />
    </Suspense>
  );
}
