'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { Flag, Check, Loader2 } from 'lucide-react';
import { reportListing } from '@Gezalink/api/public/report-listing';

/** Same keys as the mobile report sheet; the server validates against the same list. */
const REASONS = [
  ['inaccurate_details', 'Inaccurate or misleading details'],
  ['already_unavailable', 'Already rented or sold'],
  ['suspected_fraud', 'Suspected scam or fraud'],
  ['wrong_price', 'Wrong or misleading price'],
  ['wrong_location', 'Wrong location or map'],
  ['duplicate', 'Duplicate listing'],
  ['offensive_content', 'Offensive or inappropriate content'],
  ['other', 'Something else'],
] as const;

const sentKey = (listingId: string) => `reported:${listingId}`;

/**
 * Low-emphasis "Report listing" control. Files a real `listing_reports` row through
 * `reportListing` (P3.7): it shows "thanks" only after the server accepted the report, and
 * remembers it for the session so the same page does not offer a second report.
 */
export function ReportListing({ listingId }: { listingId: string }) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(sentKey(listingId))) setSent(true);
    } catch {
      /* storage blocked: the server stays idempotent for signed-in users */
    }
  }, [listingId]);

  if (sent) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Check className="size-3.5 text-primary" /> Thanks — our team will review this listing.
      </span>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-destructive"
      >
        <Flag className="size-3.5" /> {t('reportListing')}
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
        setError(res.error.message);
        return;
      }
      try {
        window.sessionStorage.setItem(sentKey(listingId), '1');
      } catch {
        /* ignore */
      }
      setSent(true);
    });
  };

  return (
    <div className="w-full max-w-sm space-y-2 rounded-lg border border-border p-3 text-xs">
      <p className="font-medium text-foreground">{t('reportListing')}</p>
      <div className="space-y-1">
        {REASONS.map(([key, label]) => (
          <label key={key} className="flex cursor-pointer items-center gap-2 text-muted-foreground">
            <input type="checkbox" checked={reasons.includes(key)} onChange={() => toggle(key)} />
            {label}
          </label>
        ))}
      </div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={1000}
        rows={2}
        placeholder="Describe the issue (optional)"
        className="w-full rounded-md border border-border bg-background p-2"
      />
      {error ? <p className="text-destructive">{error}</p> : null}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={submit}
          disabled={pending || (reasons.length === 0 && !note.trim())}
          className="inline-flex items-center gap-1.5 font-medium text-primary disabled:opacity-50"
        >
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null} Submit report
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-muted-foreground">
          Cancel
        </button>
      </div>
    </div>
  );
}
