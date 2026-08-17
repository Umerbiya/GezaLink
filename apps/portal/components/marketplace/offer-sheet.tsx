'use client';

import { useMemo, useState } from 'react';
import { CalendarDays, Check, Minus, PawPrint, Plus } from 'lucide-react';
import { submitOffer } from '@Gezalink/api/public/offers';
import type { OccupantType } from '@Gezalink/api/public/offers-core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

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

const OCCUPANT_TYPES: { key: OccupantType; label: string }[] = [
  { key: 'family', label: 'Family' },
  { key: 'individual', label: 'Individual' },
  { key: 'students', label: 'Students' },
  { key: 'company', label: 'Company' },
  { key: 'other', label: 'Other' },
];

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
  const today = useMemo(() => todayISO(), []);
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
      if (res.error || !res.data) {
        setError(res.error ?? 'Something went wrong. Please try again.');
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
        className="mx-auto max-h-[92dvh] w-full gap-0 overflow-y-auto rounded-t-2xl p-0 sm:max-w-lg"
      >
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="text-lg">Send an offer</SheetTitle>
        </SheetHeader>

        <div className="flex flex-col gap-6 px-5 py-5">
          {/* Amount */}
          <Section title={`Offer amount (ETB)${isRent ? ' / month' : ''}`}>
            <Input
              inputMode="numeric"
              placeholder="Your offer"
              value={amountText ? groupThousands(amountText) : ''}
              onChange={(e) => setAmountText(e.target.value.replace(/[^0-9]/g, ''))}
              aria-invalid={showLowError}
              className="h-11 text-base"
            />
            {showLowError ? (
              <p className="text-xs text-destructive">
                This offer is too low. Please offer a more reasonable amount.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Asking price: {groupThousands(String(Math.round(Number(listingPrice))))} ETB
                {isRent ? '/mo' : ''}
              </p>
            )}
          </Section>

          {/* Occupants */}
          <Section title="Number of occupants">
            <div className="flex w-fit items-center gap-4 rounded-lg border border-border px-2 py-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Fewer occupants"
                onClick={() => setOccupants((n) => Math.max(1, n - 1))}
              >
                <Minus className="size-4" />
              </Button>
              <span className="min-w-6 text-center text-lg font-bold">{occupants}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="More occupants"
                onClick={() => setOccupants((n) => Math.min(50, n + 1))}
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </Section>

          {/* Move-in window */}
          <Section title="Preferred move-in window">
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="flex-1 text-xs text-muted-foreground">
                Earliest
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
                Latest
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
            <Section title="Lease duration (months)">
              <Input
                inputMode="numeric"
                placeholder="Number of months"
                value={leaseText}
                onChange={(e) => setLeaseText(e.target.value.replace(/[^0-9]/g, ''))}
                aria-invalid={leaseInvalid}
                className="h-11 text-base"
              />
              {leaseInvalid && <p className="text-xs text-destructive">Enter at least 1 month.</p>}
            </Section>
          )}

          {/* Occupant type */}
          <Section title="Who will live here">
            <div className="flex flex-wrap gap-2">
              {OCCUPANT_TYPES.map((o) => {
                const active = occupantType === o.key;
                return (
                  <button
                    key={o.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setOccupantType((cur) => (cur === o.key ? undefined : o.key))}
                    className={cn(
                      'rounded-full border px-4 py-2 text-sm font-medium transition-colors',
                      active
                        ? 'border-brand bg-brand text-primary-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </Section>

          {/* Pets */}
          <button
            type="button"
            role="checkbox"
            aria-checked={hasPets}
            onClick={() => setHasPets((p) => !p)}
            className="flex items-center gap-3 rounded-lg border border-border px-4 py-3 text-left"
          >
            <span className="grid size-9 place-items-center rounded-full bg-brand-light text-brand">
              <PawPrint className="size-4" />
            </span>
            <span className="flex-1 font-medium">I have pets</span>
            <span
              className={cn(
                'grid size-6 place-items-center rounded-md border',
                hasPets ? 'border-brand bg-brand text-primary-foreground' : 'border-border',
              )}
            >
              {hasPets && <Check className="size-4" strokeWidth={3} />}
            </span>
          </button>

          <p className="text-xs text-muted-foreground">
            Offers keep your contact private until one is accepted — everything stays on GezaLink.
          </p>

          {error && (
            <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
          )}

          <Button size="lg" className="h-11 w-full" disabled={!canSubmit} onClick={submit}>
            {submitting ? 'Sending…' : 'Send offer'}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}
