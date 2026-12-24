'use client';

import { useEffect, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Check, CircleAlert, Copy, Loader2, MessageCircle, Phone, Lock, Send } from 'lucide-react';
import { revealPhoneAction } from '@Gezalink/api/modules/engagement/actions';
import { buildTelUrl, buildTelegramUrl, buildWhatsappUrl, formatPhone, phoneDigits, type ContactChannel } from '@Gezalink/core-sdk/contact';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn, formatEtb, priceUnitForPurpose } from '@/lib/utils';
import { chatErrorKey } from '@/lib/chat-errors';
import { phoneRevealEnabledAction } from '@/lib/flag-actions';
import { useGatedAction } from '@/hooks/use-gated-action';
import { useAuthStore } from '@/stores/auth';
import { VerifyContactLink } from '@/components/marketplace/verify-contact-link';
import { MessageLister } from '@/components/marketplace/message-lister';

/**
 * Listing contact surface (S5.4, spec `engagement.md` §4, decision D13): a sticky desktop rail card and a one-row mobile bar.
 *
 * The lister's phone number is NOT in the page. "Show phone" asks the server for it (`revealPhoneAction`): a guest sees "Sign in to view
 * phone" and the sign-in modal replays the tap; a signed-in member with an unverified phone is told to verify it; otherwise the number
 * appears with Call, WhatsApp (a message naming the listing, in English and Amharic) and Copy. Every reveal is logged and limited to 20
 * different listings a day. The cached listing page asks the release flag (`v2_phone_reveal`) once it has loaded; off, only the price
 * shows. Messaging, offers and viewings are their own controls under this card.
 *
 * Only conversion actions live here. Save, share and report are the header's action cluster (`ListingActions`). On a phone the bar carries
 * the price and one primary action; the number opens in a bottom sheet.
 */

type ContactProps = {
  listingId: string;
  title: string;
  reference: string;
  price: string;
  purpose: string;
  /**
   * Which channels the lister offers (names only; the number and the username come from the reveal). `null`: unknown, offer the button and let
   * the reveal decide. Empty: chat only, so there is nothing to reveal.
   */
  channels: ContactChannel[] | null;
};

/** The button says "phone" while a number is on offer, "contact" when Telegram is all there is. */
const offersNumber = (channels: ContactChannel[] | null) => channels === null || channels.includes('phone') || channels.includes('whatsapp');

export function ListingContact({ listingId, title, reference, price, purpose, channels }: ContactProps) {
  const t = useTranslations('listingContact');
  const tCommon = useTranslations('common');
  const [flagOn, setEnabled] = useState(false);
  const enabled = flagOn && (channels === null || channels.length > 0);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    void phoneRevealEnabledAction()
      .then((on) => {
        if (alive) setEnabled(on);
      })
      .catch(() => {
        /* the price stays; nothing to reveal */
      });
    return () => {
      alive = false;
    };
  }, []);

  const unit = priceUnitForPurpose(purpose);
  const purposeLabel = purpose === 'sale' ? t('forSale') : t('forRent');
  const panel = <RevealPanel listingId={listingId} title={title} reference={reference} channels={channels} />;

  return (
    <>
      {/* Desktop rail */}
      <Card className="hidden gap-4 rounded-2xl py-5 shadow-sm lg:flex">
        <CardContent className="space-y-4 px-5">
          <Price price={price} unit={unit} label={purposeLabel} variant="rail" />
          {enabled ? panel : null}
        </CardContent>
      </Card>

      {/* Mobile bar: price + one primary action. */}
      <MobileBar>
        <div className="min-w-0 flex-1">
          <Price price={price} unit={unit} label={purposeLabel} variant="bar" />
        </div>
        <MessageLister variant="bar" listingId={listingId} />
        {enabled ? (
          <Button size="touch" shape="pill" onClick={() => setSheetOpen(true)}>
            <Phone aria-hidden /> {t('contactCta')}
          </Button>
        ) : null}
      </MobileBar>

      {enabled ? (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent
            side="bottom"
            closeLabel={tCommon('close')}
            className="mx-auto max-h-[92dvh] w-full gap-0 overflow-y-auto rounded-t-2xl p-0 sm:max-w-lg"
          >
            <SheetHeader className="border-b border-border px-5 py-4">
              <SheetTitle className="text-lg">{t('contactOptions')}</SheetTitle>
            </SheetHeader>
            <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5">{panel}</div>
          </SheetContent>
        </Sheet>
      ) : null}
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

/** Asking price with its unit. */
function Price({
  price,
  unit,
  label,
  variant,
}: {
  price: string;
  unit: ReturnType<typeof priceUnitForPurpose>;
  label: string;
  variant: 'rail' | 'bar';
}) {
  const rail = variant === 'rail';
  const headline = cn('font-bold tabular-nums leading-tight', rail ? 'text-2xl' : 'truncate text-lg');
  return (
    <div className="min-w-0">
      <p className={headline}>{formatEtb(price, unit)}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

/**
 * "Show phone" and what it turns into. The number is held in state only: it is never in the server HTML, a URL or storage.
 */
function RevealPanel({ listingId, title, reference, channels }: { listingId: string; title: string; reference: string; channels: ContactChannel[] | null }) {
  const t = useTranslations('listingContact');
  const tAll = useTranslations();
  const gated = useGatedAction();
  const signedIn = useAuthStore((s) => Boolean(s.userId));
  const [pending, start] = useTransition();
  const [shown, setShown] = useState<{ phone: string | null; telegram: string | null; channels: ContactChannel[]; first: ContactChannel; left: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [needsPhone, setNeedsPhone] = useState(false);
  const [copied, setCopied] = useState(false);

  const say = (key: string) => (tAll.has(key as never) ? tAll(key as never) : tAll('inbox.errors.generic' as never));

  const reveal = () =>
    gated(
      () => {
        setProblem(null);
        setNeedsPhone(false);
        start(async () => {
          const res = await revealPhoneAction({ listing_id: listingId });
          if (res.error || !res.data) {
            if (res.error?.message === 'phone_not_verified') return setNeedsPhone(true);
            return setProblem(say(chatErrorKey(res.error)));
          }
          setShown({
            phone: res.data.phone,
            telegram: res.data.telegram_username,
            channels: res.data.channels,
            first: res.data.channel,
            left: res.data.reveals_left,
          });
        });
      },
      { reason: t('signInShowPhone') },
    );

  // The same reveal on another channel: logged (free), and the person is already on their way to the app, so a failure here is silent.
  // The channel the reveal itself logged (the lister's first) is not logged twice.
  const logChannel = (channel: ContactChannel) => {
    if (!shown || channel === shown.first) return;
    void revealPhoneAction({ listing_id: listingId, channel }).catch(() => {});
  };

  const copy = async () => {
    if (!shown?.phone) return;
    try {
      await navigator.clipboard.writeText(`+${phoneDigits(shown.phone) ?? shown.phone.replace(/[^0-9]/g, '')}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setProblem(say('inbox.errors.generic'));
    }
  };

  if (shown) {
    const has = (c: ContactChannel) => shown.channels.includes(c);
    const tel = shown.phone && has('phone') ? buildTelUrl(shown.phone) : null;
    const wa =
      shown.phone && has('whatsapp')
        ? buildWhatsappUrl(shown.phone, title, typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : null, reference)
        : null;
    const tg = shown.telegram && has('telegram') ? buildTelegramUrl(shown.telegram) : null;
    return (
      <div className="space-y-3">
        <p role="status" className="sr-only">{t('phoneShownAnnounce')}</p>
        {shown.phone ? (
          <div>
            <p className="text-xs text-muted-foreground">{t('phoneLabel')}</p>
            <p className="text-xl font-bold tabular-nums" dir="ltr">{formatPhone(shown.phone)}</p>
          </div>
        ) : null}
        <div className="flex flex-col gap-2">
          {tel ? (
            <a href={tel} onClick={() => logChannel('phone')} className={cn(buttonVariants({ size: 'touch', shape: 'pill' }), 'w-full')}>
              <Phone aria-hidden /> {t('call')}
            </a>
          ) : null}
          {wa ? (
            <a
              href={wa}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => logChannel('whatsapp')}
              className={cn(buttonVariants({ variant: 'whatsapp', size: 'touch', shape: 'pill' }), 'w-full')}
            >
              <MessageCircle aria-hidden /> {t('whatsapp')}
            </a>
          ) : null}
          {tg ? (
            <a
              href={tg}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => logChannel('telegram')}
              className={cn(buttonVariants({ variant: 'outline', size: 'touch', shape: 'pill' }), 'w-full')}
            >
              <Send aria-hidden /> {t('telegram')}
            </a>
          ) : null}
          {shown.phone ? (
            <Button type="button" variant="outline" size="touch" shape="pill" className="w-full" onClick={copy}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? t('copied') : t('copy')}
            </Button>
          ) : null}
        </div>
        {shown.left <= 5 ? <p className="text-xs text-muted-foreground">{t('revealsLeft', { count: shown.left })}</p> : null}
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3 shrink-0" aria-hidden /> {t('safetyNote')}
        </p>
        {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {needsPhone ? (
        <Alert>
          <CircleAlert aria-hidden />
          <AlertTitle>{t('verifyPhoneTitle')}</AlertTitle>
          <AlertDescription>
            <p>{t('verifyPhoneBody')}</p>
            <div className="mt-2"><VerifyContactLink /></div>
          </AlertDescription>
        </Alert>
      ) : null}
      {problem ? (
        <Alert variant="destructive" role="alert">
          <CircleAlert aria-hidden />
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      <Button type="button" size="touch" shape="pill" className="w-full" disabled={pending} onClick={reveal}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Phone aria-hidden />}{' '}
        {pending
          ? t('revealing')
          : signedIn
            ? t(offersNumber(channels) ? 'showPhone' : 'showContact')
            : t(offersNumber(channels) ? 'signInShowPhone' : 'signInShowContact')}
      </Button>
      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
        <Lock className="size-3 shrink-0" aria-hidden /> {t('revealNote')}
      </p>
    </div>
  );
}
