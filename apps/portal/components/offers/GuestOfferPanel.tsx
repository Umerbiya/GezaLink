'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import {
  cancelGuestOfferDraft, draftOfferForGuest, resendGuestOfferLink, sendGuestOfferOtp, verifyGuestOfferOtp,
} from '@Gezalink/api/actions/guest-offers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2, PhoneCall } from 'lucide-react';
import type { OfferListingChoice } from '@/components/offers/NewOfferPanel';

type Step = 'code' | 'verify' | 'offer' | 'done';

const OTP_REASON_KEY: Record<string, string> = {
  otp_invalid: 'otpInvalid',
  otp_expired: 'otpExpired',
  otp_attempts_exceeded: 'otpAttempts',
  otp_not_requested: 'otpNotRequested',
};

/**
 * Offer for a customer with NO app account (P3.3). Three steps, all recorded in `on_behalf_actions`:
 * 1. text a one-time code to the customer's phone; 2. type what the customer reads back on the
 * call (that is the proof of consent); 3. draft the offer, which texts the customer a one-time
 * link to confirm it. Nothing reaches the property side until they open the link and confirm.
 * The code is never shown here: only the customer's phone has it.
 */
export function GuestOfferPanel({
  requirementId, listings, defaults,
}: {
  requirementId: string;
  listings: OfferListingChoice[];
  defaults: { occupantCount: number | null; moveInFrom: string | null; amount: string | null };
}) {
  const t = useTranslations('guestOffer.panel');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('code');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [listingId, setListingId] = useState('');
  const [amount, setAmount] = useState(defaults.amount ?? '');
  const [occupants, setOccupants] = useState(String(defaults.occupantCount ?? 1));
  const [moveIn, setMoveIn] = useState(defaults.moveInFrom ?? '');
  const [months, setMonths] = useState('');
  const [consent, setConsent] = useState('');
  const [callRef, setCallRef] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = () => {
    setError(null);
    start(async () => {
      const res = await sendGuestOfferOtp(requirementId);
      if (res.error) { setError(describeError(res.error)); return; }
      setSentTo(res.data.sentTo);
      setCode('');
      setStep('verify');
    });
  };

  const verify = () => {
    setError(null);
    if (!/^\d{6}$/.test(code.trim())) { setError(t('errCodeFormat')); return; }
    start(async () => {
      const res = await verifyGuestOfferOtp(requirementId, code.trim());
      if (res.error) { setError(describeError(res.error)); return; }
      if (!res.data.verified) { setError(t((OTP_REASON_KEY[res.data.reason] ?? 'otpGeneric') as 'otpGeneric')); return; }
      setStep('offer');
    });
  };

  const draft = () => {
    setError(null);
    const occ = Number.parseInt(occupants, 10);
    if (!listingId) { setError(t('errListing')); return; }
    if (!amount.trim()) { setError(t('errAmount')); return; }
    if (!moveIn) { setError(t('errMoveIn')); return; }
    if (!Number.isFinite(occ) || occ < 1) { setError(t('errOccupants')); return; }
    if (!consent.trim()) { setError(t('errConsent')); return; }
    start(async () => {
      const res = await draftOfferForGuest({
        requirementId, listingId, amount: amount.trim(), occupantCount: occ, moveInDate: moveIn,
        leaseDurationMonths: months.trim() ? Number.parseInt(months, 10) : null,
        verbalConsent: consent.trim(), callReference: callRef.trim() || null,
      });
      if (res.error) {
        setError(res.error.message === 'customer_phone_unverified'
          ? t('errUnverified')
          : describeError(res.error));
        if (res.error.message === 'customer_phone_unverified') setStep('code');
        return;
      }
      setNote(res.data.linkSent ? t('draftSent') : t('draftNotSent'));
      setStep('done');
      router.refresh();
    });
  };

  const reset = (v: boolean) => {
    setOpen(v);
    if (!v) { setStep('code'); setError(null); setNote(null); setConsent(''); setCode(''); }
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><PhoneCall className="h-3.5 w-3.5" /> {t('open')}</Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent className="border-border bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription>
              {step === 'code' && t('stepCode')}
              {step === 'verify' && t('stepVerify', { phone: sentTo })}
              {step === 'offer' && t('stepOffer')}
              {step === 'done' && t('stepDone')}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            {step === 'verify' && (
              <Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder={t('codePlaceholder')} className="bg-card border-border" />
            )}
            {step === 'offer' && (
              <>
                <select value={listingId} onChange={(e) => setListingId(e.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
                  <option value="">{t('chooseListing')}</option>
                  {listings.map((l) => <option key={l.listingId} value={l.listingId}>{l.title}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-3">
                  <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t('amountPlaceholder')} className="bg-card border-border" />
                  <Input inputMode="numeric" value={occupants} onChange={(e) => setOccupants(e.target.value)} placeholder={t('occupantsPlaceholder')} className="bg-card border-border" />
                  <Input type="date" value={moveIn} onChange={(e) => setMoveIn(e.target.value)} className="bg-card border-border" />
                  <Input inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} placeholder={t('monthsPlaceholder')} className="bg-card border-border" />
                </div>
                <Textarea value={consent} onChange={(e) => setConsent(e.target.value)} rows={3} className="bg-card border-border"
                  placeholder={t('consentPlaceholder')} />
                <Input value={callRef} onChange={(e) => setCallRef(e.target.value)} placeholder={t('callRefPlaceholder')} className="bg-card border-border" />
              </>
            )}
            {step === 'done' && note && <p className="text-sm text-foreground">{note}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => reset(false)} disabled={pending}>{step === 'done' ? t('close') : t('cancel')}</Button>
            {step === 'code' && <Button onClick={send} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} {t('sendCode')}</Button>}
            {step === 'verify' && (
              <>
                <Button variant="outline" onClick={send} disabled={pending}>{t('sendNewCode')}</Button>
                <Button onClick={verify} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} {t('verify')}</Button>
              </>
            )}
            {step === 'offer' && <Button onClick={draft} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} {t('draftAndSend')}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * The row controls for a guest draft that is waiting for the customer (P5.3): when the link expires,
 * "Resend link" (texts a new one and voids the old, rate-limited) and "Cancel draft" (withdraws the
 * draft, voids the link). Both are matrix-gated server-side; the page only offers them to someone
 * who `can.guestOffer`.
 */
export function GuestDraftActions({ offerId, link }: { offerId: string; link: { expiresAt: string | null; live: boolean } | null }) {
  const t = useTranslations('guestOffer.draft');
  const locale = useLocale();
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const expiry = !link || !link.expiresAt
    ? t('noLink')
    : link.live
      ? t('expires', { when: new Date(link.expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })
      : t('expired');

  const resend = () => {
    setMsg(null);
    start(async () => {
      const res = await resendGuestOfferLink(offerId);
      if (res.error) {
        setMsg({ ok: false, text: res.error.code === 'RATE_LIMITED' ? t('rateLimited') : describeError(res.error) });
        return;
      }
      setMsg({ ok: true, text: t('resent', { phone: res.data.sentTo }) });
      router.refresh();
    });
  };

  const cancel = () => {
    if (!window.confirm(t('confirmCancel'))) return;
    setMsg(null);
    start(async () => {
      const res = await cancelGuestOfferDraft(offerId);
      if (res.error) { setMsg({ ok: false, text: describeError(res.error) }); return; }
      setMsg({ ok: true, text: t('cancelled') });
      router.refresh();
    });
  };

  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className={link?.live ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>{expiry}</span>
      <Button size="sm" variant="outline" onClick={resend} disabled={pending}>
        {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t('resend')}
      </Button>
      <Button size="sm" variant="ghost" onClick={cancel} disabled={pending}>{t('cancel')}</Button>
      {msg && <span role="status" className={msg.ok ? 'basis-full text-xs text-muted-foreground' : 'basis-full text-xs text-destructive'}>{msg.text}</span>}
    </span>
  );
}
