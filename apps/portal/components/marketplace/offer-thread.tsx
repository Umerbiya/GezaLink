'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, Check, Headset, PawPrint, Phone, Users, X } from 'lucide-react';
import {
  getOfferContact,
  getOfferThread,
  reportFallThrough,
  respondToOffer,
  withdrawOffer,
} from '@Gezalink/api/public/offers';
import { createContactAttempt } from '@Gezalink/api/public/contact-attempt';
import type {
  OccupantType,
  OfferContact,
  OfferEvent,
  OfferThread,
} from '@Gezalink/api/public/offers-core';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, formatShortDate, timeAgo } from '@/lib/utils';
import { threadStatusPill, groupThousands } from '@/lib/offer-status';

const MIN_OFFER_FRACTION = 0.5;

const OCCUPANT_LABELS: Record<OccupantType, string> = {
  family: 'Family',
  individual: 'Individual',
  students: 'Students',
  company: 'Company',
  other: 'Other',
};

function eventLine(ev: OfferEvent, viewerRole: OfferThread['viewerRole'], tenantName: string): string {
  const who = ev.actorRole === viewerRole ? 'You' : ev.actorRole === 'tenant' ? tenantName : 'The owner';
  const amount = ev.amount != null ? `${groupThousands(ev.amount)} ETB` : '';
  switch (ev.type) {
    case 'offer':
      return `${who} offered ${amount}`;
    case 'counter':
      return `${who} countered at ${amount}`;
    case 'accept':
      return `${who} accepted the offer`;
    case 'decline':
      return `${who} declined the offer`;
    case 'withdraw':
      return `${who} withdrew the offer`;
    case 'auto_decline':
      return 'Offer closed — another offer was accepted';
    case 'fell_through':
      return `${who} reported the arrangement fell through`;
  }
}

function SummaryRow({ icon: Icon, label }: { icon: typeof Users; label: string }) {
  return (
    <div className="flex items-center gap-2.5 text-sm">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span>{label}</span>
    </div>
  );
}

export function OfferThreadView({ initialThread }: { initialThread: OfferThread }) {
  const [thread, setThread] = useState<OfferThread>(initialThread);
  const [contact, setContact] = useState<OfferContact | null>(null);
  const [busy, setBusy] = useState(false);
  const [countering, setCountering] = useState(false);
  const [counterText, setCounterText] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Contact routing unlocks once accepted (O7).
  useEffect(() => {
    if (thread.status === 'accepted' && !contact) {
      getOfferContact(thread.id)
        .then((res) => {
          if (res.data) setContact(res.data);
        })
        .catch(() => {});
    }
  }, [thread.status, thread.id, contact]);

  const isMyTurn =
    (thread.status === 'awaiting_owner' && thread.viewerRole === 'owner') ||
    (thread.status === 'awaiting_tenant' && thread.viewerRole === 'tenant');
  const canWithdraw = thread.viewerRole === 'tenant' && thread.status === 'awaiting_owner';

  // Managed (high-value) listings give the buyer a named advisor. Show it during
  // the live negotiation so the buyer never sees a passive "waiting" void.
  const showAdvisor =
    thread.isHighValue &&
    thread.viewerRole === 'tenant' &&
    (thread.status === 'awaiting_owner' || thread.status === 'awaiting_tenant');
  const advisorFirstName = thread.advisorName?.trim().split(/\s+/)[0] ?? 'Your advisor';
  const advisorSubtitle =
    thread.status === 'awaiting_owner'
      ? `${advisorFirstName} is following up with the owner on your offer — you don’t need to contact anyone.`
      : `${advisorFirstName} is here to help. Review the owner’s response below.`;

  // Local gate only — the amount sent to the RPC stays the raw digit string; the
  // server re-validates against the listing price.
  const minOffer = Math.round(Number(thread.listingPrice) * MIN_OFFER_FRACTION);
  const counterValid = Number(counterText) >= minOffer;

  const pill = threadStatusPill(thread.status, isMyTurn);

  const runAction = async (action: () => Promise<{ error?: string }>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await action();
    if (res.error) {
      setError(res.error);
      setBusy(false);
      return;
    }
    const fresh = await getOfferThread(thread.id);
    if (fresh.data) setThread(fresh.data);
    setCountering(false);
    setCounterText('');
    setBusy(false);
  };

  const openContactCall = async () => {
    if (!contact) return;
    if (contact.mode === 'direct') {
      window.location.href = `tel:${contact.phone}`;
    } else {
      // Managed listing — route through the call center (records a ContactAttempt).
      const res = await createContactAttempt(thread.listingId);
      if (res.callCenterPhone) window.location.href = `tel:${res.callCenterPhone}`;
    }
  };

  return (
    <>
      <div className="mx-auto max-w-2xl space-y-5 px-4 py-6 pb-32 sm:px-6">
        {/* Header card */}
        <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <Link href={`/listings/${thread.listingId}`} className="block font-semibold hover:underline">
            {thread.listingTitle}
          </Link>
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground">Current offer</p>
              <p className="text-2xl font-bold text-brand">{groupThousands(thread.currentAmount)} ETB</p>
              <p className="text-xs text-muted-foreground">Asking {groupThousands(thread.listingPrice)} ETB</p>
            </div>
            <span className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-semibold', pill.className)}>
              {pill.label}
            </span>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            {thread.viewerRole === 'owner' && <SummaryRow icon={Users} label={`From ${thread.tenantName}`} />}
            <SummaryRow
              icon={Users}
              label={`${thread.occupantCount} occupant${thread.occupantCount === 1 ? '' : 's'}${
                thread.occupantType ? ` · ${OCCUPANT_LABELS[thread.occupantType]}` : ''
              }`}
            />
            <SummaryRow
              icon={CalendarDays}
              label={`${
                thread.moveInEndDate
                  ? `Move-in ${formatShortDate(thread.moveInDate)} – ${formatShortDate(thread.moveInEndDate)}`
                  : `Move-in ${formatShortDate(thread.moveInDate)}`
              }${thread.leaseDurationMonths ? ` · ${thread.leaseDurationMonths}-month lease` : ''}`}
            />
            {thread.hasPets && <SummaryRow icon={PawPrint} label="Has pets" />}
          </div>
        </div>

        {/* Advisor (managed listings, during negotiation) */}
        {showAdvisor && (
          <div className="flex items-start gap-3 rounded-2xl border border-brand/20 bg-brand-light p-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-primary-foreground">
              <Headset className="size-5" />
            </span>
            <div>
              <p className="text-sm font-semibold">{advisorFirstName} · your GezaLink advisor</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{advisorSubtitle}</p>
            </div>
          </div>
        )}

        {/* Contact card (after acceptance, O7) */}
        {thread.status === 'accepted' && (
          <div className="space-y-3 rounded-2xl border border-brand bg-brand-light p-4">
            <div className="flex items-center gap-2">
              <Check className="size-4 text-brand" strokeWidth={2.5} />
              <p className="font-semibold text-brand">Offer accepted</p>
            </div>
            {contact?.mode === 'direct' ? (
              <>
                <p className="text-sm text-muted-foreground">
                  You can now contact {contact.name} directly to arrange the viewing.
                </p>
                <Button className="w-full gap-2" onClick={openContactCall}>
                  <Phone className="size-4" /> Call {contact.name}
                </Button>
              </>
            ) : contact?.mode === 'call_center' ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {contact.advisorName?.trim()
                    ? `${contact.advisorName.trim().split(/\s+/)[0]} is arranging your viewing — confirming availability with the owner and scheduling a time. You’ll receive a confirmation here. No need to contact the owner directly.`
                    : 'Your GezaLink advisor is arranging your viewing — confirming availability with the owner and scheduling a time. You’ll receive a confirmation here.'}
                </p>
                <Button className="w-full gap-2" onClick={openContactCall}>
                  <Phone className="size-4" /> Call your advisor
                </Button>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Loading contact details…</p>
            )}

            {/* Fall-through — either party can report an accepted arrangement collapsed. */}
            <button
              type="button"
              className="w-full border-t border-brand/20 pt-3 text-center text-xs font-semibold text-muted-foreground underline"
              onClick={() => {
                if (
                  window.confirm(
                    thread.isHighValue
                      ? "Let us know the arrangement fell through — your GezaLink advisor will follow up and re-list the property. This isn't a rejection of anyone's terms."
                      : "Let us know the arrangement fell through. The listing reopens for new offers. This isn't a rejection of anyone's terms.",
                  )
                ) {
                  void runAction(() => reportFallThrough(thread.id));
                }
              }}
            >
              The arrangement fell through
            </button>
          </div>
        )}

        {/* Fall-through notice (terminal) */}
        {thread.status === 'fell_through' && (
          <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
            <p className="font-semibold">This arrangement fell through</p>
            <p className="text-sm text-muted-foreground">
              The accepted offer didn’t proceed to a lease. This is not a rejection of anyone’s terms.
              {thread.isHighValue
                ? ' Your GezaLink advisor will follow up on next steps.'
                : ' The listing is open again for new offers.'}
            </p>
          </div>
        )}

        {/* Expiry notice (terminal) */}
        {thread.status === 'expired' && (
          <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
            <p className="font-semibold">This offer expired</p>
            <p className="text-sm text-muted-foreground">
              It closed automatically after going without a response. No terms were rejected — you can
              start a new offer on the listing if it’s still available.
            </p>
          </div>
        )}

        {/* Timeline (O5) */}
        <div className="space-y-3">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">History</p>
          {thread.events.map((ev) => (
            <div key={ev.id} className="flex items-start gap-3">
              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" />
              <div className="min-w-0 flex-1">
                <p className="text-sm">{eventLine(ev, thread.viewerRole, thread.tenantName)}</p>
                <p className="text-xs text-muted-foreground">{timeAgo(ev.createdAt)}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Action bar (O4) */}
      {(isMyTurn || canWithdraw) && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto max-w-2xl">
            {error && <p className="mb-2 text-center text-sm text-destructive">{error}</p>}
            {countering ? (
              <div className="space-y-3">
                <div>
                  <Input
                    inputMode="numeric"
                    placeholder="Counter amount (ETB)"
                    value={counterText ? groupThousands(counterText) : ''}
                    onChange={(e) => setCounterText(e.target.value.replace(/[^0-9]/g, ''))}
                    aria-invalid={counterText.length > 0 && !counterValid}
                    className="h-11 text-base"
                  />
                  {counterText.length > 0 && !counterValid && (
                    <p className="mt-1 text-xs text-destructive">This amount is too low.</p>
                  )}
                </div>
                <div className="flex gap-3">
                  <Button
                    variant="outline"
                    className="h-11 flex-1"
                    onClick={() => {
                      setCountering(false);
                      setCounterText('');
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    className="h-11 flex-1"
                    disabled={!counterValid || busy}
                    onClick={() => void runAction(() => respondToOffer(thread.id, 'counter', counterText))}
                  >
                    Send counter
                  </Button>
                </div>
              </div>
            ) : isMyTurn ? (
              <div className="space-y-2.5">
                <div className="flex gap-3">
                  <Button
                    variant="destructive"
                    className="h-11 flex-1"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('Decline this offer? This ends the negotiation.')) {
                        void runAction(() => respondToOffer(thread.id, 'decline'));
                      }
                    }}
                  >
                    Decline
                  </Button>
                  <Button variant="outline" className="h-11 flex-1" onClick={() => setCountering(true)}>
                    Counter
                  </Button>
                </div>
                <Button
                  className="h-11 w-full"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Accept ${groupThousands(thread.currentAmount)} ETB?`)) {
                      void runAction(() => respondToOffer(thread.id, 'accept'));
                    }
                  }}
                >
                  Accept {groupThousands(thread.currentAmount)} ETB
                </Button>
              </div>
            ) : canWithdraw ? (
              <Button
                variant="destructive"
                className="h-11 w-full gap-2"
                disabled={busy}
                onClick={() => {
                  if (window.confirm('Withdraw your pending offer?')) {
                    void runAction(() => withdrawOffer(thread.id));
                  }
                }}
              >
                <X className="size-4" /> Withdraw offer
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
