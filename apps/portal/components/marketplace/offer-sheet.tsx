'use client';

import { useId, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarDays, Minus, PawPrint, Plus } from 'lucide-react';
import { submitOffer } from '@Gezalink/api/public/offers';
import type { OccupantType } from '@Gezalink/api/public/offers-core';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useSessionRecovery } from '@/hooks/use-session-recovery';
import { ChoiceGroup } from '@/components/marketplace/choice-group';

/**
 * Tenant "Send an offer" sheet (plan W51) — web parity with the mobile
 * `components/offer-sheet.tsx`. A structured, no-free-text form: amount, occupant
 * count, move-in window (earliest + latest), lease duration (rent only),
 * occupant-type chips, and a pets flag. Submission goes through the `submitOffer`
 * server action (path A → the same `submit_offer` RPC mobile uses).
 *
 * The 0.5× min-offer gate is a client courtesy only; the RPC re-validates it
 * server-side (O2), so the copy never reveals the exact floor.
 */

const MIN_OFFER_FRACTION = 0.5;

const OCCUPANT_TYPES: OccupantType[] = ['family', 'individual', 'students', 'company', 'other'];

/** Group a bare digit string in thousands without ever touching a float. */
function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Local (not UTC) YYYY-MM-DD — the move-in floor is "today" in the user's zone. */
function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function OfferSheet({
  open,
  onOpenChange,
  listingId,
  listingPrice,
  isRent,
  onSubmitted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listingId: string;
  /** Asking price as a decimal string (never round-tripped through a float). */
  listingPrice: string;
  /** Rentals show the lease-duration field; sales hide it. */
  isRent: boolean;
  onSubmitted: (offerId: string) => void;
}) {
  const t = useTranslations('offers');
  const tCommon = useTranslations('common');
  const recoverSession = useSessionRecovery();
  const today = useMemo(() => todayISO(), []);
  const amountId = useId();
  const occupantsId = useId();
  const moveInId = useId();
  const leaseId = useId();
  const occupantTypeId = useId();
  const minOffer = Math.round(Number(listingPrice) * MIN_OFFER_FRACTION);

  const [amountText, setAmountText] = useState('');
  const [occupants, setOccupants] = useState(1);
  const [moveInStart, setMoveInStart] = useState('');
  const [moveInEnd, setMoveInEnd] = useState('');
  const [occupantType, setOccupantType] = useState<OccupantType | undefined>(undefined);
  const [leaseText, setLeaseText] = useState('');
  const [hasPets, setHasPets] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // `amountText` holds the raw digit string (submitted intact); `amount` is a
  // numeric parse used only for the local min-offer gate — the RPC re-validates.
  const amount = Number(amountText);
  const amountValid = amount >= minOffer;
  const showLowError = amountText.length > 0 && amount > 0 && amount < minOffer;

  const moveInValid = !!moveInStart && !!moveInEnd && moveInEnd >= moveInStart;

  const leaseMonths = Number(leaseText.replace(/[^0-9]/g, ''));
  const leaseInvalid = isRent && leaseText.length > 0 && leaseMonths < 1;
  const effectiveLease: number | null = isRent && leaseMonths >= 1 ? leaseMonths : null;

  const canSubmit = amountValid && moveInValid && !leaseInvalid && !submitting;

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await submitOffer({
        listingId,
        amount: amountText,
        occupantCount: occupants,
        moveInDate: moveInStart,
        moveInEndDate: moveInEnd,
        leaseDurationMonths: effectiveLease,
        occupantType: occupantType ?? null,
        hasPets,
      });
      // Session drifted since the gate (expired/cleared cookie) — re-auth and
      // replay the submit instead of surfacing a dead "please sign in" error.
      if (recoverSession(res, () => void submit())) return;
      if (res.error || !res.data) {
        setError(res.error ?? t('sheet.genericError'));
        return;
      }
      onSubmitted(res.data.offerId);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        closeLabel={tCommon('close')}
        className="mx-auto max-h-[92dvh] w-full gap-0 overflow-y-auto rounded-t-2xl p-0 sm:max-w-lg"
      >
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="text-lg">{t('sheet.title')}</SheetTitle>
        </SheetHeader>

        <div className="flex flex-col gap-6 px-5 py-5">
          {/* Amount */}
          <Section id={amountId} title={isRent ? t('sheet.amountLabelRent') : t('sheet.amountLabel')}>
            <Input
              aria-labelledby={amountId}
              inputMode="numeric"
              placeholder={t('sheet.amountPlaceholder')}
              value={amountText ? groupThousands(amountText) : ''}
              onChange={(e) => setAmountText(e.target.value.replace(/[^0-9]/g, ''))}
              aria-invalid={showLowError}
              className="h-11 text-base"
            />
            {showLowError ? (
              <p className="text-xs text-destructive">{t('sheet.tooLow')}</p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t(isRent ? 'sheet.askingPriceRent' : 'sheet.askingPrice', {
                  amount: groupThousands(String(Math.round(Number(listingPrice)))),
                })}
              </p>
            )}
          </Section>

          {/* Occupants */}
          <Section id={occupantsId} title={t('sheet.occupantsLabel')}>
            <div role="group" aria-labelledby={occupantsId} className="flex w-fit items-center gap-2 rounded-lg border border-border p-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-touch"
                aria-label={t('sheet.fewerOccupants')}
                onClick={() => setOccupants((n) => Math.max(1, n - 1))}
              >
                <Minus className="size-4" />
              </Button>
              <span className="min-w-8 text-center text-lg font-bold tabular-nums" aria-live="polite">{occupants}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-touch"
                aria-label={t('sheet.moreOccupants')}
                onClick={() => setOccupants((n) => Math.min(50, n + 1))}
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </Section>

          {/* Move-in window */}
          <Section id={moveInId} title={t('sheet.moveInLabel')}>
            <div role="group" aria-labelledby={moveInId} className="flex flex-col gap-2 sm:flex-row">
              <label className="flex-1 text-xs text-muted-foreground">
                {t('sheet.earliest')}
                <div className="relative mt-1">
                  <Input
                    type="date"
                    min={today}
                    value={moveInStart}
                    onChange={(e) => {
                      setMoveInStart(e.target.value);
                      if (moveInEnd && e.target.value > moveInEnd) setMoveInEnd('');
                    }}
                    className="h-11 text-base"
                  />
                  <CalendarDays className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                </div>
              </label>
              <label className="flex-1 text-xs text-muted-foreground">
                {t('sheet.latest')}
                <div className="relative mt-1">
                  <Input
                    type="date"
                    min={moveInStart || today}
                    value={moveInEnd}
                    onChange={(e) => setMoveInEnd(e.target.value)}
                    className="h-11 text-base"
                  />
                  <CalendarDays className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                </div>
              </label>
            </div>
          </Section>

          {/* Lease duration — rentals only */}
          {isRent && (
            <Section id={leaseId} title={t('sheet.leaseLabel')}>
              <Input
                aria-labelledby={leaseId}
                inputMode="numeric"
                placeholder={t('sheet.leasePlaceholder')}
                value={leaseText}
                onChange={(e) => setLeaseText(e.target.value.replace(/[^0-9]/g, ''))}
                aria-invalid={leaseInvalid}
                className="h-11 text-base"
              />
              {leaseInvalid && <p className="text-xs text-destructive">{t('sheet.leaseMin')}</p>}
            </Section>
          )}

          {/* Occupant type (optional: pressing the chosen one clears it) */}
          <Section id={occupantTypeId} title={t('sheet.occupantTypeLabel')}>
            <ChoiceGroup<OccupantType>
              aria-labelledby={occupantTypeId}
              pill
              allowEmpty
              className="[&_[data-slot=toggle-group-item]]:h-11"
              choices={OCCUPANT_TYPES.map((o) => ({ value: o, label: t(`occupantType.${o}`) }))}
              value={occupantType ? [occupantType] : []}
              onChange={(next) => setOccupantType(next[0])}
            />
          </Section>

          {/* Pets */}
          <Label className="min-h-11 cursor-pointer gap-3 rounded-lg border border-border px-4 py-3 has-data-checked:border-primary">
            <span className="grid size-9 place-items-center rounded-full bg-brand-light text-brand-text">
              <PawPrint className="size-4" aria-hidden />
            </span>
            <span className="flex-1 font-medium">{t('sheet.hasPets')}</span>
            <Checkbox checked={hasPets} onCheckedChange={(v) => setHasPets(v === true)} />
          </Label>

          <p className="text-xs text-muted-foreground">{t('sheet.privacyNote')}</p>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <Button size="touch" shape="pill" className="w-full" disabled={!canSubmit} onClick={submit}>
            {submitting ? t('sheet.sending') : t('sheet.send')}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** A labelled group: the title carries `id`, which the control (or its group) names itself by. */
function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <p id={id} className="text-xs font-medium uppercase tracking-widest text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}
