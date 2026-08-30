'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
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
import { useSessionRecovery } from '@/hooks/use-session-recovery';
import { cn, formatShortDate, timeAgo } from '@/lib/utils';
import { threadStatusPill, groupThousands } from '@/lib/offer-status';

const MIN_OFFER_FRACTION = 0.5;

type Translator = ReturnType<typeof useTranslations<'offers'>>;

const EVENT_KEY: Record<OfferEvent['type'], string> = {
  offer: 'event.offer',
  counter: 'event.counter',
  accept: 'event.accept',
  decline: 'event.decline',
  withdraw: 'event.withdraw',
  auto_decline: 'event.autoDecline',
  fell_through: 'event.fellThrough',
};

function eventLine(
  t: Translator,
  ev: OfferEvent,
  viewerRole: OfferThread['viewerRole'],
  tenantName: string,
): string {
  const who =
    ev.actorRole === viewerRole
      ? t('event.you')
      : ev.actorRole === 'tenant'
        ? tenantName
        : t('event.theOwner');
  const amount = ev.amount != null ? t('amountEtb', { amount: groupThousands(ev.amount) }) : '';
  return t(EVENT_KEY[ev.type], { who, amount });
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
  const t = useTranslations('offers');
  const recoverSession = useSessionRecovery();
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
  const advisorFirstName = thread.advisorName?.trim().split(/\s+/)[0] ?? t('thread.advisorDefault');
  const advisorSubtitle =
    thread.status === 'awaiting_owner'
      ? t('thread.advisorWaitingOwner', { name: advisorFirstName })
      : t('thread.advisorReview', { name: advisorFirstName });

  // Local gate only — the amount sent to the RPC stays the raw digit string; the
  // server re-validates against the listing price.
  const minOffer = Math.round(Number(thread.listingPrice) * MIN_OFFER_FRACTION);
  const counterValid = Number(counterText) >= minOffer;

  const pill = threadStatusPill(thread.status, isMyTurn);

  // Composed summary lines — built from whole messages, never by concatenating
  // translated fragments (word order differs between en and am).
  const occupants = t('thread.occupants', { count: thread.occupantCount });
  const occupantsLabel = thread.occupantType
    ? t('thread.occupantsWithType', { occupants, type: t(`occupantType.${thread.occupantType}`) })
    : occupants;
  const moveIn = thread.moveInEndDate
    ? t('thread.moveInRange', {
        start: formatShortDate(thread.moveInDate),
        end: formatShortDate(thread.moveInEndDate),
      })
    : t('thread.moveIn', { date: formatShortDate(thread.moveInDate) });
  const moveInLabel = thread.leaseDurationMonths
    ? t('thread.withLease', { moveIn, months: thread.leaseDurationMonths })
    : moveIn;

  const runAction = async (action: () => Promise<{ error?: string; code?: string }>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await action();
    // Expired session → re-auth in the modal, then replay this exact action.
    if (recoverSession(res, () => void runAction(action))) {
      setBusy(false);
      return;
    }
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
              <p className="text-xs text-muted-foreground">{t('thread.currentOffer')}</p>
              <p className="text-2xl font-bold text-brand">
                {t('amountEtb', { amount: groupThousands(thread.currentAmount) })}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('thread.asking', { amount: groupThousands(thread.listingPrice) })}
              </p>
            </div>
            <span className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-semibold', pill.className)}>
              {t(pill.labelKey)}
            </span>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            {thread.viewerRole === 'owner' && (
              <SummaryRow icon={Users} label={t('thread.fromTenant', { name: thread.tenantName })} />
            )}
            <SummaryRow icon={Users} label={occupantsLabel} />
            <SummaryRow icon={CalendarDays} label={moveInLabel} />
            {thread.hasPets && <SummaryRow icon={PawPrint} label={t('thread.hasPets')} />}
          </div>
        </div>

        {/* Advisor (managed listings, during negotiation) */}
        {showAdvisor && (
          <div className="flex items-start gap-3 rounded-2xl border border-brand/20 bg-brand-light p-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-primary-foreground">
              <Headset className="size-5" />
            </span>
            <div>
              <p className="text-sm font-semibold">{t('thread.advisorTitle', { name: advisorFirstName })}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{advisorSubtitle}</p>
            </div>
          </div>
        )}

        {/* Contact card (after acceptance, O7) */}
        {thread.status === 'accepted' && (
          <div className="space-y-3 rounded-2xl border border-brand bg-brand-light p-4">
            <div className="flex items-center gap-2">
              <Check className="size-4 text-brand" strokeWidth={2.5} />
              <p className="font-semibold text-brand">{t('thread.accepted')}</p>
            </div>
            {contact?.mode === 'direct' ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {t('thread.contactDirect', { name: contact.name })}
                </p>
                <Button className="w-full gap-2" onClick={openContactCall}>
                  <Phone className="size-4" /> {t('thread.callName', { name: contact.name })}
                </Button>
              </>
            ) : contact?.mode === 'call_center' ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {contact.advisorName?.trim()
                    ? t('thread.contactManagedNamed', {
                        name: contact.advisorName.trim().split(/\s+/)[0],
                      })
                    : t('thread.contactManaged')}
                </p>
                <Button className="w-full gap-2" onClick={openContactCall}>
                  <Phone className="size-4" /> {t('thread.callAdvisor')}
                </Button>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('thread.loadingContact')}</p>
            )}

            {/* Fall-through — either party can report an accepted arrangement collapsed. */}
            <button
              type="button"
              className="w-full border-t border-brand/20 pt-3 text-center text-xs font-semibold text-muted-foreground underline"
              onClick={() => {
                if (
                  window.confirm(
                    thread.isHighValue
                      ? t('thread.fellThroughConfirmManaged')
                      : t('thread.fellThroughConfirm'),
                  )
                ) {
                  void runAction(() => reportFallThrough(thread.id));
                }
              }}
            >
              {t('thread.fellThroughAction')}
            </button>
          </div>
        )}

        {/* Fall-through notice (terminal) */}
        {thread.status === 'fell_through' && (
          <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
            <p className="font-semibold">{t('thread.fellThroughTitle')}</p>
            <p className="text-sm text-muted-foreground">
              {thread.isHighValue
                ? t('thread.fellThroughBodyManaged')
                : t('thread.fellThroughBodyDirect')}
            </p>
          </div>
        )}

        {/* Expiry notice (terminal) */}
        {thread.status === 'expired' && (
          <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
            <p className="font-semibold">{t('thread.expiredTitle')}</p>
            <p className="text-sm text-muted-foreground">{t('thread.expiredBody')}</p>
          </div>
        )}

        {/* Timeline (O5) */}
        <div className="space-y-3">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            {t('thread.history')}
          </p>
          {thread.events.map((ev) => (
            <div key={ev.id} className="flex items-start gap-3">
              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" />
              <div className="min-w-0 flex-1">
                <p className="text-sm">{eventLine(t, ev, thread.viewerRole, thread.tenantName)}</p>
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
                    placeholder={t('thread.counterPlaceholder')}
                    value={counterText ? groupThousands(counterText) : ''}
                    onChange={(e) => setCounterText(e.target.value.replace(/[^0-9]/g, ''))}
                    aria-invalid={counterText.length > 0 && !counterValid}
                    className="h-11 text-base"
                  />
                  {counterText.length > 0 && !counterValid && (
                    <p className="mt-1 text-xs text-destructive">{t('thread.counterTooLow')}</p>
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
                    {t('thread.cancel')}
                  </Button>
                  <Button
                    className="h-11 flex-1"
                    disabled={!counterValid || busy}
                    onClick={() => void runAction(() => respondToOffer(thread.id, 'counter', counterText))}
                  >
                    {t('thread.sendCounter')}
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
                      if (window.confirm(t('thread.declineConfirm'))) {
                        void runAction(() => respondToOffer(thread.id, 'decline'));
                      }
                    }}
                  >
                    {t('thread.decline')}
                  </Button>
                  <Button variant="outline" className="h-11 flex-1" onClick={() => setCountering(true)}>
                    {t('thread.counter')}
                  </Button>
                </div>
                <Button
                  className="h-11 w-full"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(t('thread.acceptConfirm', { amount: groupThousands(thread.currentAmount) }))) {
                      void runAction(() => respondToOffer(thread.id, 'accept'));
                    }
                  }}
                >
                  {t('thread.accept', { amount: groupThousands(thread.currentAmount) })}
                </Button>
              </div>
            ) : canWithdraw ? (
              <Button
                variant="destructive"
                className="h-11 w-full gap-2"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(t('thread.withdrawConfirm'))) {
                    void runAction(() => withdrawOffer(thread.id));
                  }
                }}
              >
                <X className="size-4" /> {t('thread.withdraw')}
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
