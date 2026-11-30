'use client';

import { useId, useState, useSyncExternalStore, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Loader2 } from 'lucide-react';
import { reportListing } from '@Gezalink/api/public/report-listing';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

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
 * "Report this listing" form, in a dialog opened from the listing's overflow menu. Files a real
 * `listing_reports` row through `reportListing` (P3.7): it shows "thanks" only after the server
 * accepted the report, and remembers it for the session so the same page does not offer a second one.
 * The dialog is controlled by its parent because the trigger is a menu item, not a button.
 */
export function ReportListingDialog({
  listingId,
  open,
  onOpenChange,
}: {
  listingId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const tCommon = useTranslations('common');
  const t = useTranslations('report');
  // Server snapshot is `false`, so SSR and hydration agree; the client then
  // reads sessionStorage without a setState-in-effect round trip.
  const sentEarlier = useSyncExternalStore(noopSubscribe, () => readSent(listingId), () => false);
  const [sentNow, setSentNow] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const noteId = useId();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const sent = sentEarlier || sentNow;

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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">{tCommon('reportListing')}</DialogTitle>
        </DialogHeader>

        {sent ? (
          <div role="status" className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <Check className="size-4 shrink-0 text-brand-text" aria-hidden /> {t('thanks')}
          </div>
        ) : (
          <>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {REASONS.map((key) => (
                <Label
                  key={key}
                  className="cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 font-normal text-muted-foreground transition-colors hover:bg-muted has-data-checked:text-foreground"
                >
                  <Checkbox checked={reasons.includes(key)} onCheckedChange={() => toggle(key)} className="mt-0.5" />
                  {t(`reason.${key}`)}
                </Label>
              ))}
            </div>
            <div>
              <Label htmlFor={noteId} className="sr-only">
                {t('notePlaceholder')}
              </Label>
              <Textarea
                id={noteId}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={1000}
                rows={2}
                placeholder={t('notePlaceholder')}
                className="min-h-0 rounded-xl bg-background p-3"
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-danger-text">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)} variant="ghost" size="md" shape="pill">
                {tCommon('cancel')}
              </Button>
              <Button
                type="button"
                onClick={submit}
                disabled={pending || (reasons.length === 0 && !note.trim())}
                size="md"
                shape="pill"
              >
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {t('submit')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
