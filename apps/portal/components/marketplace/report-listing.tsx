'use client';

import { useState, useSyncExternalStore, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Flag, Check, Loader2 } from 'lucide-react';
import { reportListing } from '@Gezalink/api/public/report-listing';
import { ctaVariants } from '@/components/marketplace/cta';

/** Same keys as the mobile report sheet; the server validates against the same list. */
const REASONS = [
  'inaccurate_details',
  'already_unavailable',
  'suspected_fraud',
  'wrong_price',
  'wrong_location',
  'duplicate',
  'offensive_content',
  'other',
] as const;

/** Server error codes → copy keys in the `report` namespace. */
const ERROR_KEYS: Record<string, 'errorValidation' | 'errorRateLimited' | 'errorNotFound' | 'errorGeneric'> = {
  VALIDATION_ERROR: 'errorValidation',
  RATE_LIMITED: 'errorRateLimited',
  NOT_FOUND: 'errorNotFound',
};

const sentKey = (listingId: string) => `reported:${listingId}`;
const noopSubscribe = () => () => {};

function readSent(listingId: string): boolean {
  try {
    return window.sessionStorage.getItem(sentKey(listingId)) !== null;
  } catch {
    return false; // storage blocked: the server stays idempotent for signed-in users
  }
}

/**
 * Low-emphasis "Report listing" control. Files a real `listing_reports` row through
 * `reportListing` (P3.7): it shows "thanks" only after the server accepted the report, and
 * remembers it for the session so the same page does not offer a second report.
 */
export function ReportListing({ listingId }: { listingId: string }) {
  const tCommon = useTranslations('common');
  const t = useTranslations('report');
  // Server snapshot is `false`, so SSR and hydration agree; the client then
  // reads sessionStorage without a setState-in-effect round trip.
  const sentEarlier = useSyncExternalStore(noopSubscribe, () => readSent(listingId), () => false);
  const [sentNow, setSentNow] = useState(false);
  const [open, setOpen] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (sentEarlier || sentNow) {
    return (
      <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Check className="size-3.5 text-brand" aria-hidden /> {t('thanks')}
      </span>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-danger-bg hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Flag className="size-3.5" aria-hidden /> {tCommon('reportListing')}
      </button>
    );
  }

  const toggle = (key: string) =>
    setReasons((r) => (r.includes(key) ? r.filter((x) => x !== key) : [...r, key]));

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const res = await reportListing({ listingId, reasons, note: note.trim() || undefined });
      if (res.error) {
        setError(t(ERROR_KEYS[res.error.code] ?? 'errorGeneric'));
        return;
      }
      try {
        window.sessionStorage.setItem(sentKey(listingId), '1');
      } catch {
        /* ignore */
      }
      setSentNow(true);
    });
  };

  return (
    <fieldset className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-4 text-sm shadow-sm">
      <legend className="sr-only">{tCommon('reportListing')}</legend>
      <p className="font-semibold text-foreground" aria-hidden>
        {tCommon('reportListing')}
      </p>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {REASONS.map((key) => (
          <label
            key={key}
            className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-muted-foreground transition-colors hover:bg-muted has-[:checked]:text-foreground"
          >
            <input
              type="checkbox"
              checked={reasons.includes(key)}
              onChange={() => toggle(key)}
              className="mt-0.5 size-4 shrink-0 accent-brand"
            />
            {t(`reason.${key}`)}
          </label>
        ))}
      </div>
      <label className="block">
        <span className="sr-only">{t('notePlaceholder')}</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={1000}
          rows={2}
          placeholder={t('notePlaceholder')}
          className="w-full rounded-xl border border-border bg-background p-3 text-sm outline-none transition-[border-color,box-shadow] focus-visible:border-brand focus-visible:ring-4 focus-visible:ring-brand/15"
        />
      </label>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={pending || (reasons.length === 0 && !note.trim())}
          className={ctaVariants({ size: 'sm' })}
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {t('submit')}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={ctaVariants({ variant: 'ghost', size: 'sm' })}>
          {tCommon('cancel')}
        </button>
      </div>
    </fieldset>
  );
}
