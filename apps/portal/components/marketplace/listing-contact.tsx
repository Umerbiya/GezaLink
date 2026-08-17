'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { MessageCircle, Send, Phone, ShieldCheck, Heart, Lock, Tag, CalendarClock } from 'lucide-react';
import { createContactAttempt } from '@Gezalink/api/public/contact-attempt';
import { Button } from '@/components/ui/button';
import { cn, formatEtb, priceUnitForPurpose } from '@/lib/utils';
import { useGatedAction } from '@/hooks/use-gated-action';
import { useFavoritesStore } from '@/stores/favorites';
import { ShareButton } from '@/components/marketplace/share-button';
import { OfferSheet } from '@/components/marketplace/offer-sheet';
import { ScheduleViewingSheet } from '@/components/marketplace/schedule-viewing-sheet';
import { DiscountCountdown } from '@/components/marketplace/discount-countdown';
import { isDiscountActive } from '@/lib/discount';
import { useRouter } from '@/i18n/navigation';

/**
 * Listing contact surface (managed marketplace, pr.md Stage 1–2). Renders a sticky
 * desktop rail card and a fixed mobile bottom bar in one of two modes:
 *
 *  • DIRECT (`showDirectContact` — below-threshold listing): the owner's WhatsApp /
 *    Call / Telegram affordances are shown immediately. No lead, no gating.
 *  • MANAGED (high-value listing): contact routes through GezaLink. Tapping
 *    "Talk to GezaLink" signs the tenant in, records a ContactAttempt (NOT a Lead —
 *    the call center creates the Lead once the customer actually reaches them), then
 *    reveals the call-center / company channels. This protects owners from bypass.
 */

const WA = '#25D366';
const TG = '#0088CC'; // mobile token parity (theme/tokens.ts `telegram`)

function waLink(number: string, title: string) {
  return `https://wa.me/${number.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`I'm interested in: ${title}`)}`;
}
function tgLink(handle: string) {
  const h = handle.trim();
  // A bare number → phone deep link; a @username / t.me url passes through.
  if (/^\+?[0-9]+$/.test(h)) return `https://t.me/+${h.replace(/[^0-9]/g, '')}`;
  if (h.startsWith('http')) return h;
  return `https://t.me/${h.replace(/^@/, '')}`;
}

interface Channels {
  wa: string | null;
  tg: string | null;
  tel: string | null;
}

export function ListingContact({
  listingId,
  title,
  price,
  dealPrice,
  dealExpiresAt,
  purpose,
  showDirectContact,
  whatsappLink,
  telegramLink,
  directPhone,
  callCenterPhone,
  companyWhatsapp,
  companyTelegram,
}: {
  listingId: string;
  title: string;
  price: string;
  dealPrice: string | null;
  dealExpiresAt: string | null;
  purpose: string;
  showDirectContact: boolean;
  whatsappLink: string | null;
  telegramLink: string | null;
  directPhone: string | null;
  callCenterPhone: string | null;
  companyWhatsapp: string | null;
  companyTelegram: string | null;
}) {
  const t = useTranslations('listingContact');
  const gated = useGatedAction();
  const router = useRouter();
  const [connected, setConnected] = useState<Channels | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);

  // Managed-marketplace (high-value) listings are the negotiable ones — mirror the
  // mobile CTA, which shows "Send Offer" exactly when contact is GezaLink-mediated.
  const canOffer = !showDirectContact;

  // Active price drop (G9): struck asking + discounted headline + ticking countdown.
  const dealActive = isDiscountActive({ price, dealPrice, dealExpiresAt });
  const unit = priceUnitForPurpose(purpose);
  const purposeLabel = purpose === 'sale' ? t('forSale') : t('forRent');

  // Gate the sheet behind auth; the sheet reopens after sign-in (§4 replay).
  const openOffer = () =>
    gated(() => setOfferOpen(true), { reason: t('signInOffer') });

  // "Schedule viewing" is gated the same way; below-threshold listings self-book
  // via `requestShowing`, managed listings are routed to the call center (mobile parity).
  const openSchedule = () =>
    gated(() => setScheduleOpen(true), { reason: t('signInSchedule') });

  const hydrated = useFavoritesStore((s) => s.hydrated);
  const isFav = useFavoritesStore((s) => s.ids.includes(listingId));
  const toggleFav = useFavoritesStore((s) => s.toggle);
  const saved = hydrated && isFav;

  // DIRECT mode channels are known up-front. MANAGED mode channels are only
  // revealed after a ContactAttempt is recorded.
  const channels: Channels | null = showDirectContact
    ? {
        wa: whatsappLink,
        tg: telegramLink,
        tel: directPhone,
      }
    : connected;

  const unlocked = showDirectContact || connected !== null;

  const connect = () =>
    gated(
      async () => {
        setConnecting(true);
        try {
          const res = await createContactAttempt(listingId);
          setConnected({
            wa: res.companyWhatsapp ? waLink(res.companyWhatsapp, title) : null,
            tg: res.companyTelegram ? tgLink(res.companyTelegram) : null,
            tel: res.callCenterPhone ?? null,
          });
        } finally {
          setConnecting(false);
        }
      },
      { reason: t('signInTalk') },
    );

  const channelButtons = (variant: 'rail' | 'bar') => {
    if (!channels) return null;
    const items = [
      channels.tel && (
        <a
          key="tel"
          href={`tel:${channels.tel}`}
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#0E7A57] font-medium text-white hover:opacity-90"
        >
          <Phone className="size-4" /> {t('call')}
        </a>
      ),
      channels.wa && (
        <a
          key="wa"
          href={channels.wa}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg font-medium text-white hover:opacity-90"
          style={{ backgroundColor: WA }}
        >
          <MessageCircle className="size-4" /> {t('whatsapp')}
        </a>
      ),
      channels.tg && (
        <a
          key="tg"
          href={channels.tg}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg font-medium text-white hover:opacity-90"
          style={{ backgroundColor: TG }}
        >
          <Send className="size-4" /> {t('telegram')}
        </a>
      ),
    ].filter(Boolean);

    return <div className={cn(variant === 'rail' ? 'flex flex-col gap-2' : 'flex gap-2')}>{items}</div>;
  };

  return (
    <>
      {/* Desktop rail */}
      <div className="hidden rounded-2xl border border-border bg-card p-5 shadow-sm lg:block">
        <div className="flex items-center gap-3 border-b border-border pb-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-light text-brand">
            <ShieldCheck className="size-6" />
          </span>
          <div>
            <p className="text-sm font-semibold">{t('verifiedBy')}</p>
            <p className="text-xs text-muted-foreground">
              {showDirectContact ? t('kartaChecked') : t('kartaCheckedRouted')}
            </p>
          </div>
        </div>

        <div className="pt-4">
          {dealActive && dealPrice ? (
            <>
              <div className="flex flex-wrap items-baseline gap-2">
                <p className="text-3xl font-bold tracking-tight text-[var(--danger)]">{formatEtb(dealPrice, unit)}</p>
                <p className="text-base font-medium text-muted-foreground line-through">{formatEtb(price, unit)}</p>
              </div>
              <div className="flex items-center gap-2">
                <p className="text-sm text-muted-foreground">{purposeLabel}</p>
                {dealExpiresAt && <DiscountCountdown expiresAt={dealExpiresAt} />}
              </div>
            </>
          ) : (
            <>
              <p className="text-3xl font-bold tracking-tight">{formatEtb(price, unit)}</p>
              <p className="text-sm text-muted-foreground">{purposeLabel}</p>
            </>
          )}
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => toggleFav(listingId)}
            aria-pressed={saved}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-border px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <Heart className={cn('size-4', saved && 'fill-[var(--danger)] text-[var(--danger)]')} />
            {saved ? t('saved') : t('save')}
          </button>
          <ShareButton title={title} className="flex-1 justify-center" />
        </div>

        <div className="mt-4 space-y-3">
          {/* Managed listings are negotiable: Send Offer is the primary CTA, with
              "Talk to GezaLink" (below) as the secondary contact path. */}
          {canOffer && (
            <Button className="w-full gap-2" size="lg" onClick={openOffer}>
              <Tag className="size-4" /> {t('sendOffer')}
            </Button>
          )}
          {unlocked ? (
            <div className="space-y-3">
              {channelButtons('rail')}
              {!showDirectContact && (
                <p className="text-xs text-muted-foreground">
                  {t('onPlatformNote')}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <Button
                variant="outline"
                className="w-full gap-2"
                size="lg"
                disabled={connecting}
                onClick={connect}
              >
                <MessageCircle className="size-4" /> {connecting ? t('connecting') : t('talkToGezalink')}
              </Button>
              <p className="flex items-center justify-center gap-1.5 pt-1 text-center text-xs text-muted-foreground">
                <Lock className="size-3" /> {t('routedNote')}
              </p>
            </div>
          )}

          {/* Schedule a viewing — always available (gated). Self-serve for direct
              listings; routed to the call center for managed ones (mobile parity). */}
          <Button
            variant="outline"
            className="w-full gap-2"
            size="lg"
            onClick={openSchedule}
          >
            <CalendarClock className="size-4" /> {t('scheduleViewing')}
          </Button>
        </div>
      </div>

      {/* Mobile sticky bottom bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-7xl flex-col gap-2">
          <div className="flex items-center gap-3">
            <div className="min-w-0">
              {dealActive && dealPrice ? (
                <>
                  <p className="truncate text-lg font-bold leading-tight text-[var(--danger)]">
                    {formatEtb(dealPrice, unit)}{' '}
                    <span className="text-xs font-medium text-muted-foreground line-through">{formatEtb(price)}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {purposeLabel}
                    {dealExpiresAt && <> · <DiscountCountdown expiresAt={dealExpiresAt} /></>}
                  </p>
                </>
              ) : (
                <>
                  <p className="truncate text-lg font-bold leading-tight">{formatEtb(price, unit)}</p>
                  <p className="text-xs text-muted-foreground">{purposeLabel}</p>
                </>
              )}
            </div>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleFav(listingId)}
                aria-label={saved ? t('removeFromSaved') : t('saveHome')}
                className="grid size-11 shrink-0 place-items-center rounded-full border border-border text-muted-foreground"
              >
                <Heart className={cn('size-5', saved && 'fill-[var(--danger)] text-[var(--danger)]')} />
              </button>
              {unlocked ? (
                channelButtons('bar')
              ) : (
                <Button
                  size="lg"
                  variant={canOffer ? 'outline' : 'default'}
                  className="gap-2"
                  disabled={connecting}
                  onClick={connect}
                >
                  <MessageCircle className="size-4" /> {connecting ? '…' : t('talkToGezalink')}
                </Button>
              )}
            </div>
          </div>
          {/* Send Offer is the primary action for negotiable (managed) listings. */}
          {canOffer && (
            <Button size="lg" className="w-full gap-2" onClick={openOffer}>
              <Tag className="size-4" /> {t('sendOffer')}
            </Button>
          )}
          <Button size="lg" variant="outline" className="w-full gap-2" onClick={openSchedule}>
            <CalendarClock className="size-4" /> {t('scheduleViewing')}
          </Button>
        </div>
      </div>

      {canOffer && (
        <OfferSheet
          open={offerOpen}
          onOpenChange={setOfferOpen}
          listingId={listingId}
          listingPrice={price}
          isRent={purpose !== 'sale'}
          onSubmitted={(offerId) => {
            setOfferOpen(false);
            router.push(`/offers/${offerId}`);
          }}
        />
      )}

      <ScheduleViewingSheet
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        listingId={listingId}
        callCenterPhone={callCenterPhone}
      />
    </>
  );
}
