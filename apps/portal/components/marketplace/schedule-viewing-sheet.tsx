'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarClock, CheckCircle2, Phone } from 'lucide-react';
import { getShowingEligibility, requestShowing } from '@Gezalink/api/public/showings';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link } from '@/i18n/navigation';
import { useSessionRecovery } from '@/hooks/use-session-recovery';
import { cn } from '@/lib/utils';

/**
 * "Schedule viewing" sheet (plan W49 line 162, the affordance deferred out of W56).
 *
 * Web parity with mobile `listing/[id].tsx` scheduling. Below the anti-leakage
 * threshold (a direct listing) the tenant self-books a viewing through the built
 * `requestShowing` action, which creates a `ShowingRequest` that then surfaces in
 * `/appointments` (W56). For a managed (high-value) listing `getShowingEligibility`
 * returns `LEAD_REQUIRED` — self-serve is closed by design, so we mirror mobile and
 * route the tenant to the call center, which books the tour.
 *
 * The caller gates opening this sheet behind `useGatedAction`, so by the time it
 * renders the tenant is signed in and the intent has replayed after auth.
 */

type Phase =
  | { kind: 'loading' }
  | { kind: 'form' }
  | { kind: 'managed' } // high-value: call center books (LEAD_REQUIRED)
  | { kind: 'duplicate' }
  | { kind: 'unavailable' }
  | { kind: 'error' }
  | { kind: 'done' };

/** Local (not UTC) `YYYY-MM-DDTHH:mm` — the earliest a viewing can be booked is now. */
function nowLocalISO(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export function ScheduleViewingSheet({
  open,
  onOpenChange,
  listingId,
  callCenterPhone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listingId: string;
  callCenterPhone: string | null;
}) {
  const t = useTranslations('scheduleViewing');
  const recoverSession = useSessionRecovery();
  const recoverRef = useRef(recoverSession);
  recoverRef.current = recoverSession;
  // Lets the post-re-auth replay re-run the *current* eligibility check.
  const checkRef = useRef<() => void>(() => {});

  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [when, setWhen] = useState('');
  const [note, setNote] = useState('');
  const [minWhen, setMinWhen] = useState(nowLocalISO);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Check eligibility each time the sheet opens. All state writes happen in the
  // async resolution (not synchronously in the effect body) — the fresh-start
  // reset lives in `handleOpenChange` when the sheet closes, so a reopen never
  // flashes a stale success/error screen.
  useEffect(() => {
    if (!open) return;
    let active = true;
    const check = () => {
      getShowingEligibility(listingId).then((res) => {
        if (!active) return;
        setMinWhen(nowLocalISO());
        if (res.eligible) return setPhase({ kind: 'form' });
        switch (res.reason) {
          case 'UNAUTHENTICATED':
            // Session drifted after the gate — re-auth, then re-check.
            if (recoverRef.current(res.reason, () => checkRef.current())) return;
            return setPhase({ kind: 'error' });
          case 'LEAD_REQUIRED':
            return setPhase({ kind: 'managed' });
          case 'DUPLICATE_SHOWING':
            return setPhase({ kind: 'duplicate' });
          case 'LISTING_NOT_ACTIVE':
            return setPhase({ kind: 'unavailable' });
          default:
            return setPhase({ kind: 'error' });
        }
      });
    };
    checkRef.current = check;
    check();
    return () => {
      active = false;
    };
  }, [open, listingId]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setPhase({ kind: 'loading' });
      setWhen('');
      setNote('');
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    if (!when || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await requestShowing({
        listing_id: listingId,
        scheduled_at: when,
        tenant_note: note.trim() || undefined,
      });
      if (res.error) {
        // Session expired between opening the sheet and submitting — re-auth and
        // replay the request rather than dropping the tenant's chosen slot.
        if (recoverSession(res, () => void submit())) return;
        // A race (e.g. the listing closed, or a duplicate slipped in between the
        // eligibility check and submit) — reflect the terminal reason inline.
        if (res.error === 'DUPLICATE_SHOWING') return setPhase({ kind: 'duplicate' });
        if (res.error === 'LEAD_REQUIRED') return setPhase({ kind: 'managed' });
        if (res.error === 'LISTING_NOT_ACTIVE') return setPhase({ kind: 'unavailable' });
        setError(t('genericError'));
        return;
      }
      setPhase({ kind: 'done' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="bottom"
        className="mx-auto max-h-[92dvh] w-full gap-0 overflow-y-auto rounded-t-2xl p-0 sm:max-w-lg"
      >
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="text-lg">{t('title')}</SheetTitle>
        </SheetHeader>

        <div className="flex flex-col gap-5 px-5 py-5">
          {phase.kind === 'loading' && (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('checking')}</p>
          )}

          {phase.kind === 'form' && (
            <>
              <div className="flex flex-col gap-2.5">
                <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
                  {t('dateLabel')}
                </p>
                <div className="relative">
                  <Input
                    type="datetime-local"
                    min={minWhen}
                    value={when}
                    onChange={(e) => setWhen(e.target.value)}
                    className="h-11 text-base"
                  />
                  <CalendarClock className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                </div>
              </div>

              <div className="flex flex-col gap-2.5">
                <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
                  {t('noteLabel')}
                </p>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value.slice(0, 300))}
                  rows={3}
                  placeholder={t('notePlaceholder')}
                  className="w-full resize-none rounded-lg border border-border bg-transparent px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <p className="text-xs text-muted-foreground">{t('trackNote')}</p>

              {error && (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
              )}

              <Button size="lg" className="h-11 w-full" disabled={!when || submitting} onClick={submit}>
                {submitting ? t('submitting') : t('submit')}
              </Button>
            </>
          )}

          {phase.kind === 'managed' && (
            <div className="flex flex-col items-center gap-4 py-4 text-center">
              <span className="grid size-12 place-items-center rounded-full bg-brand-light text-brand">
                <CalendarClock className="size-6" />
              </span>
              <div>
                <p className="font-semibold">{t('managedTitle')}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t('managedBody')}</p>
              </div>
              {callCenterPhone && (
                <a
                  href={`tel:${callCenterPhone}`}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0E7A57] font-medium text-white hover:opacity-90"
                >
                  <Phone className="size-4" /> {t('callGezalink')}
                </a>
              )}
            </div>
          )}

          {phase.kind === 'duplicate' && (
            <div className="flex flex-col items-center gap-4 py-4 text-center">
              <span className="grid size-12 place-items-center rounded-full bg-brand-light text-brand">
                <CalendarClock className="size-6" />
              </span>
              <div>
                <p className="font-semibold">{t('duplicateTitle')}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t('duplicateBody')}</p>
              </div>
              <Link
                href="/appointments"
                onClick={() => handleOpenChange(false)}
                className={cn(buttonVariants({ size: 'lg' }), 'h-11 w-full')}
              >
                {t('viewMyViewings')}
              </Link>
            </div>
          )}

          {phase.kind === 'unavailable' && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t('unavailable')}
            </p>
          )}

          {phase.kind === 'error' && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t('checkError')}
            </p>
          )}

          {phase.kind === 'done' && (
            <div className="flex flex-col items-center gap-4 py-4 text-center">
              <span className="grid size-12 place-items-center rounded-full bg-brand-light text-brand">
                <CheckCircle2 className="size-6" />
              </span>
              <div>
                <p className="font-semibold">{t('doneTitle')}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t('doneBody')}</p>
              </div>
              <Link
                href="/appointments"
                onClick={() => handleOpenChange(false)}
                className={cn(buttonVariants({ size: 'lg' }), 'h-11 w-full')}
              >
                {t('viewMyViewings')}
              </Link>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
