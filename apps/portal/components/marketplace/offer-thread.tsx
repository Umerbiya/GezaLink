'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarDays, Check, Headset, PawPrint, Phone, Users, X } from 'lucide-react';
import {
  confirmOfferDraft,
  declineOfferDraft,
  getOfferContact,
  getOfferThread,
  reportFallThrough,
  respondToOffer,
  withdrawOffer,
} from '@Gezalink/api/public/offers';
import { getContactChannels } from '@Gezalink/api/public/contact-channels';
import { isOfferDraft, offerTurn } from '@Gezalink/api/public/offers-core';
import type {
  OfferContact,
  OfferEvent,
  OfferThread,
} from '@Gezalink/api/public/offers-core';
import { Link } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
      : ev.actorRole === 'customer'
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
    if (thread.state === 'accepted' && !contact) {
      getOfferContact(thread.id)
        .then((res) => {
          if (res.data) setContact(res.data);
        })
        .catch(() => {});
    }
  }, [thread.state, thread.id, contact]);

  // Whose move it is comes from `state`: a draft and an owner counter are both the customer's
  // to act on, but only the counter has Accept / Decline / Counter — the draft has Confirm / Decline.
  const isDraft = isOfferDraft(thread);
  const turn = offerTurn(thread);
  const isMyTurn = !isDraft && turn === thread.viewerRole;
  const canConfirmDraft = isDraft && thread.viewerRole === 'customer';
  const canWithdraw = thread.viewerRole === 'customer' && turn === 'property';

  // The customer's advisor (the requirement's current advisor), shown whenever the
  // customer has one — not only while a negotiation is live. A draft is the advisor's
  // own work, so it is called out by name.
  const advisorFirstName = thread.advisorName?.trim().split(/\s+/)[0] ?? t('thread.advisorDefault');
  const showAdvisor = thread.viewerRole === 'customer' && !!thread.advisorName?.trim();
  const advisorSubtitle = isDraft
    ? t('thread.advisorDrafted', { name: advisorFirstName })
    : thread.state === 'submitted'
      ? thread.ghost
        ? t('thread.advisorFollowingUp', { name: advisorFirstName })
        : t('thread.advisorWaitingOwner', { name: advisorFirstName })
      : thread.state === 'countered'
        ? t('thread.advisorReview', { name: advisorFirstName })
        : t('thread.advisorHere', { name: advisorFirstName });

  // Local gate only — the amount sent to the RPC stays the raw digit string; the
  // server re-validates against the listing price.
  const minOffer = Math.round(Number(thread.listingPrice) * MIN_OFFER_FRACTION);
  const counterValid = Number(counterText) >= minOffer;

  const pill = threadStatusPill(thread, isMyTurn);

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
      // Managed listing — route through GezaLink's call-centre number.
      const res = await getContactChannels(thread.listingId);
      if (res.callCenterPhone) window.location.href = `tel:${res.callCenterPhone}`;
    }
  };

  return (
    <>
      <div className="space-y-5 py-6 pb-32">
        {/* Header card */}
        <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <Link href={`/listings/${thread.listingId}`} className="block rounded-sm font-semibold outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
            {thread.listingTitle}
          </Link>
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground">{t('thread.currentOffer')}</p>
              <p className="text-2xl font-bold text-brand-text">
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
            {thread.viewerRole === 'property' && (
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
            <div className="min-w-0">
              <p className="text-sm font-semibold">{t('thread.advisorTitle', { name: advisorFirstName })}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{advisorSubtitle}</p>
              {thread.advisorPhone && (
                <a
                  href={`tel:${thread.advisorPhone}`}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-brand-text outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Phone className="size-3.5" /> {t('thread.callAdvisor')}
                </a>
              )}
            </div>
          </div>
        )}

        {/* Contact card (after acceptance, O7) */}
        {thread.state === 'accepted' && (
          <div className="space-y-3 rounded-2xl border border-brand bg-brand-light p-4">
            <div className="flex items-center gap-2">
              <Check className="size-4 text-brand-text" strokeWidth={2.5} />
              <p className="font-semibold text-brand-text">{t('thread.accepted')}</p>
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
            <Button
              variant="ghost"
              size="md"
              className="w-full text-xs font-semibold text-muted-foreground underline"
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
            </Button>
          </div>
        )}

        {/* Fall-through notice (terminal) */}
        {thread.state === 'fell_through' && (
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
        {thread.state === 'expired' && (
          <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
            <p className="font-semibold">{t('thread.expiredTitle')}</p>
            <p className="text-sm text-muted-foreground">{t('thread.expiredBody')}</p>
          </div>
        )}

        {/* Closed because the situation changed, not because anyone said no. */}
        {thread.state === 'rejected' &&
          thread.closeReason &&
          ['competing_offer_won', 'listing_unavailable', 'requirement_closed'].includes(thread.closeReason) && (
            <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
              <p className="font-semibold">{t('thread.closedTitle')}</p>
              <p className="text-sm text-muted-foreground">{t(`thread.closeReason.${thread.closeReason}`)}</p>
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
      {(isMyTurn || canWithdraw || canConfirmDraft) && (
        <div className="fixed inset-x-0 bottom-0 z-(--z-bar) border-t border-border bg-background/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto max-w-2xl">
            {error && (
              <Alert variant="destructive" className="mb-2">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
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
            ) : canConfirmDraft ? (
              <div className="space-y-2.5">
                <p className="text-center text-sm text-muted-foreground">
                  {t('thread.draftPrompt', { name: advisorFirstName, amount: groupThousands(thread.currentAmount) })}
                </p>
                <div className="flex gap-3">
                  <Button
                    variant="outline"
                    className="h-11 flex-1"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(t('thread.draftDeclineConfirm'))) {
                        void runAction(() => declineOfferDraft(thread.id));
                      }
                    }}
                  >
                    {t('thread.draftDecline')}
                  </Button>
                  <Button
                    className="h-11 flex-1"
                    disabled={busy}
                    onClick={() => void runAction(() => confirmOfferDraft(thread.id))}
                  >
                    {t('thread.draftConfirm')}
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
