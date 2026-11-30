'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleAlert, MessageCircle, Phone, Send, Lock, Tag } from 'lucide-react';
import { recordContactInquiry } from '@Gezalink/api/public/inquiries';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn, formatEtb, priceUnitForPurpose } from '@/lib/utils';
import { tgLink, waLink } from '@/lib/contact-links';
import { useGatedAction } from '@/hooks/use-gated-action';
import { OfferSheet } from '@/components/marketplace/offer-sheet';
import { DiscountCountdown } from '@/components/marketplace/discount-countdown';
import { isDiscountActive } from '@/lib/discount';
import { useRouter } from '@/i18n/navigation';

/**
 * Listing contact surface (managed marketplace, pr.md Stage 1–2): a sticky desktop rail card and a
 * one-row mobile bar, in one of two modes:
 *
 *  • DIRECT (`showDirectContact` — below-threshold listing): the owner's WhatsApp /
 *    Call / Telegram affordances are shown immediately. No inquiry, no gating.
 *  • MANAGED (high-value listing): contact routes through GezaLink. "Send offer" is the primary
 *    action; "Talk to GezaLink" signs the customer in, records an Inquiry
 *    (`recordContactInquiry` → `create_inquiry`, which also finds-or-creates their
 *    Customer and Requirement), then reveals the company channels. There is no
 *    "schedule a viewing" action here: showings are booked by the advisor (D2).
 *    This protects owners from bypass.
 *
 * Only conversion actions live here. Save, share and report are the header's action cluster
 * (`ListingActions`), not repeated in the rail or the bar. On a phone the bar carries the price and
 * one primary action; the secondary contact path opens in a bottom sheet.
 */

interface Channels {
  wa: string | null;
  tg: string | null;
  tel: string | null;
}

type ContactProps = {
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
};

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
}: ContactProps) {
  const t = useTranslations('listingContact');
  const tCommon = useTranslations('common');
  const gated = useGatedAction();
  const router = useRouter();
  const [connected, setConnected] = useState<Channels | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectFailed, setConnectFailed] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Managed-marketplace (high-value) listings are the negotiable ones — mirror the
  // mobile CTA, which shows "Send Offer" exactly when contact is GezaLink-mediated.
  const canOffer = !showDirectContact;

  // Active price drop (G9): struck asking + discounted headline + ticking countdown.
  const dealActive = isDiscountActive({ price, dealPrice, dealExpiresAt });
  const unit = priceUnitForPurpose(purpose);
  const purposeLabel = purpose === 'sale' ? t('forSale') : t('forRent');

  // Gate the sheet behind auth; the sheet reopens after sign-in (§4 replay).
  const openOffer = () => gated(() => setOfferOpen(true), { reason: t('signInOffer') });

  const channels: Channels | null = showDirectContact
    ? { wa: whatsappLink, tg: telegramLink, tel: directPhone }
    : connected;
  const unlocked = showDirectContact || connected !== null;

  const connect = () =>
    gated(
      async () => {
        setConnecting(true);
        setConnectFailed(false);
        try {
          const res = await recordContactInquiry(listingId);
          setConnected({
            wa: res.companyWhatsapp ? waLink(res.companyWhatsapp, t('waPrefill', { title })) : null,
            tg: res.companyTelegram ? tgLink(res.companyTelegram) : null,
            tel: res.callCenterPhone ?? null,
          });
        } catch {
          setConnectFailed(true);
        } finally {
          setConnecting(false);
        }
      },
      { reason: t('signInTalk') },
    );

  const contactPanel = (
    <ContactPanel
      channels={channels}
      unlocked={unlocked}
      managed={!showDirectContact}
      connecting={connecting}
      failed={connectFailed}
      onConnect={connect}
    />
  );

  return (
    <>
      {/* Desktop rail */}
      <Card className="hidden gap-4 rounded-2xl py-5 shadow-sm lg:flex">
        <CardContent className="space-y-4 px-5">
          <Price price={price} dealPrice={dealPrice} dealExpiresAt={dealExpiresAt} dealActive={dealActive} unit={unit} label={purposeLabel} variant="rail" />
          {canOffer && (
            <Button size="touch" shape="pill" className="w-full" onClick={openOffer}>
              <Tag aria-hidden /> {t('sendOffer')}
            </Button>
          )}
          {contactPanel}
        </CardContent>
      </Card>

      {/* Mobile bar: price + one primary action. */}
      <MobileBar>
        <div className="min-w-0 flex-1">
          <Price price={price} dealPrice={dealPrice} dealExpiresAt={dealExpiresAt} dealActive={dealActive} unit={unit} label={purposeLabel} variant="bar" />
        </div>
        {canOffer ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="icon-touch"
              shape="pill"
              aria-label={t('contactOptions')}
              onClick={() => setSheetOpen(true)}
            >
              <MessageCircle aria-hidden />
            </Button>
            <Button size="touch" shape="pill" onClick={openOffer}>
              <Tag aria-hidden /> {t('sendOffer')}
            </Button>
          </>
        ) : (
          <Button size="touch" shape="pill" onClick={() => setSheetOpen(true)}>
            <Phone aria-hidden /> {t('contactCta')}
          </Button>
        )}
      </MobileBar>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="bottom"
          closeLabel={tCommon('close')}
          className="mx-auto max-h-[92dvh] w-full gap-0 overflow-y-auto rounded-t-2xl p-0 sm:max-w-lg"
        >
          <SheetHeader className="border-b border-border px-5 py-4">
            <SheetTitle className="text-lg">{t('contactOptions')}</SheetTitle>
          </SheetHeader>
          <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5">{contactPanel}</div>
        </SheetContent>
      </Sheet>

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
    </>
  );
}

/**
 * Fixed bottom bar for phones. It steps aside while the footer is on screen (so it never sits on
 * the footer links) and pads for the iOS home indicator. Hidden, it is inert: not focusable, not read.
 */
function MobileBar({ children }: { children: React.ReactNode }) {
  const [footerVisible, setFooterVisible] = useState(false);

  useEffect(() => {
    const footer = document.querySelector('footer');
    if (!footer) return;
    const io = new IntersectionObserver(([entry]) => setFooterVisible(entry.isIntersecting));
    io.observe(footer);
    return () => io.disconnect();
  }, []);

  return (
    <div
      inert={footerVisible}
      className={cn(
        'fixed inset-x-0 bottom-0 z-(--z-bar) border-t border-border bg-background/95 backdrop-blur transition-transform duration-200 motion-reduce:transition-none lg:hidden',
        footerVisible && 'translate-y-full',
      )}
    >
      <div className="mx-auto flex max-w-7xl items-center gap-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {children}
      </div>
    </div>
  );
}

/** Asking price with its unit; during a price drop, the discounted price leads and the old one is struck. */
function Price({
  price,
  dealPrice,
  dealExpiresAt,
  dealActive,
  unit,
  label,
  variant,
}: {
  price: string;
  dealPrice: string | null;
  dealExpiresAt: string | null;
  dealActive: boolean;
  unit: ReturnType<typeof priceUnitForPurpose>;
  label: string;
  variant: 'rail' | 'bar';
}) {
  const rail = variant === 'rail';
  const headline = cn('font-bold tabular-nums leading-tight', rail ? 'text-2xl' : 'truncate text-lg');
  const struck = 'text-sm font-medium text-muted-foreground line-through';

  if (dealActive && dealPrice) {
    return (
      <div className="min-w-0">
        <p className={cn(headline, 'text-danger-text')}>{formatEtb(dealPrice, unit)}</p>
        <p className={cn('flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground', !rail && 'flex-nowrap truncate')}>
          <span className={cn(struck, 'text-xs')}>{formatEtb(price, unit)}</span>
          {dealExpiresAt && <DiscountCountdown expiresAt={dealExpiresAt} />}
        </p>
      </div>
    );
  }
  return (
    <div className="min-w-0">
      <p className={headline}>{formatEtb(price, unit)}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

/**
 * The contact path below the primary action, shared by the rail and the bottom sheet:
 * the company/owner channels once unlocked, otherwise "Talk to GezaLink" with its trust line.
 * A failed unlock is an inline, retryable alert; a successful one is announced politely.
 */
function ContactPanel({
  channels,
  unlocked,
  managed,
  connecting,
  failed,
  onConnect,
}: {
  channels: Channels | null;
  unlocked: boolean;
  managed: boolean;
  connecting: boolean;
  failed: boolean;
  onConnect: () => void;
}) {
  const t = useTranslations('listingContact');

  return (
    <div className="space-y-3">
      {/* Always mounted so the announcement is read when its text appears. */}
      <p role="status" className="sr-only">
        {unlocked && managed ? t('connectedAnnounce') : ''}
      </p>

      {unlocked ? (
        <>
          <ChannelButtons channels={channels} />
          {managed && <p className="text-xs text-muted-foreground">{t('onPlatformNote')}</p>}
        </>
      ) : (
        <>
          {failed && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden />
              <AlertTitle>{t('connectError')}</AlertTitle>
              <AlertDescription>
                <Button type="button" variant="outline" size="sm" onClick={onConnect} disabled={connecting}>
                  {t('retry')}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <Button type="button" variant="outline" size="touch" shape="pill" className="w-full" disabled={connecting} onClick={onConnect}>
            <MessageCircle aria-hidden /> {connecting ? t('connecting') : t('talkToGezalink')}
          </Button>
          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
            <Lock className="size-3 shrink-0" aria-hidden /> {t('routedNote')}
          </p>
        </>
      )}
    </div>
  );
}

/** Call / WhatsApp / Telegram links, each styled by the `Button` variants (contrast-checked tokens). */
function ChannelButtons({ channels }: { channels: Channels | null }) {
  const t = useTranslations('listingContact');
  if (!channels) return null;
  const link = 'w-full';
  return (
    <div className="flex flex-col gap-2">
      {channels.tel && (
        <a href={`tel:${channels.tel}`} className={cn(buttonVariants({ size: 'touch', shape: 'pill' }), link)}>
          <Phone aria-hidden /> {t('call')}
        </a>
      )}
      {channels.wa && (
        <a
          href={channels.wa}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(buttonVariants({ variant: 'whatsapp', size: 'touch', shape: 'pill' }), link)}
        >
          <MessageCircle aria-hidden /> {t('whatsapp')}
        </a>
      )}
      {channels.tg && (
        <a
          href={channels.tg}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(buttonVariants({ variant: 'telegram', size: 'touch', shape: 'pill' }), link)}
        >
          <Send aria-hidden /> {t('telegram')}
        </a>
      )}
    </div>
  );
}
