'use client';

import { useEffect, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { submitOfferAction } from '@Gezalink/api/modules/engagement/actions';
import { validateOfferDraft } from '@Gezalink/core-sdk/offers';
import { Link } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useGatedAction } from '@/hooks/use-gated-action';
import { offersEnabledAction } from '@/lib/flag-actions';
import { cn } from '@/lib/utils';
import { etb, lastMoveInDate, OFFER_LIMITS, offerAmountBand, offerErrorKey, todayInAddis } from '@/lib/offers';

/**
 * "Make an offer" on a listing (S5.2, spec `engagement.md` §2): a button that signs the visitor in first, then a form with the fields of the
 * listing's purpose. A rent offer is the monthly rent, a move-in date and a lease term; a sale offer is the price and an optional financing
 * note (decision Q7). The band (-50% to +20% of the asking price) is shown before the visitor types and checked here with the same rule
 * the server applies (`@Gezalink/core-sdk/offers`); the server is the authority and answers with the reason when it disagrees.
 *
 * A listing that is already under offer takes no new offer, so the button gives way to a line that says so (the visitor can still message
 * the lister); a listing that is not active shows nothing.
 */
export function OfferComposer({
  listingId,
  price,
  purpose,
  status,
  className,
}: {
  listingId: string;
  /** The asking price, a decimal string. */
  price: string;
  purpose: 'rent' | 'sale';
  status: string;
  className?: string;
}) {
  const t = useTranslations('offers');
  const gated = useGatedAction();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [form, setForm] = useState({ amount: '', moveIn: '', lease: '12', financing: '', message: '' });
  // The listing page is cached for guests, so the release flag (`v2_offers`) is asked once the page has loaded; off means no button at all.
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let alive = true;
    void offersEnabledAction().then((on) => alive && setEnabled(on)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (!enabled) return null;
  if (status === 'under_offer') {
    return <p className={cn('rounded-xl border border-border bg-muted/40 p-3 text-sm text-muted-foreground', className)}>{t('composer.underOffer')}</p>;
  }
  if (status !== 'active') return null;

  const asking = Number(price);
  const band = offerAmountBand(asking);
  const isRent = purpose === 'rent';
  const today = todayInAddis();
  const say = (key: string) => (t.has(key.replace(/^offers\./, '') as never) ? t(key.replace(/^offers\./, '') as never) : t('errors.generic'));
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const submit = () => {
    const amount = Number(form.amount);
    const lease = Number(form.lease);
    const bad = validateOfferDraft({
      purpose,
      price: asking,
      amount,
      moveInDate: isRent ? form.moveIn : null,
      leaseTermMonths: isRent ? lease : null,
      financingNote: isRent ? null : form.financing,
      message: form.message,
      today,
    });
    if (bad) return setProblem(say(`errors.${bad}`));
    setProblem(null);
    start(async () => {
      const res = await submitOfferAction({
        listing_id: listingId,
        amount,
        move_in_date: isRent ? form.moveIn : null,
        lease_term_months: isRent ? lease : null,
        financing_note: isRent ? null : form.financing.trim() || null,
        message: form.message.trim() || null,
      });
      if (res.error) return setProblem(say(offerErrorKey(res.error)));
      setSent(true);
    });
  };

  const close = () => {
    if (pending) return;
    setOpen(false);
    if (sent) {
      setSent(false);
      setForm({ amount: '', moveIn: '', lease: '12', financing: '', message: '' });
    }
  };

  return (
    <>
      <Button type="button" size="lg" variant="outline" className={cn('w-full', className)} onClick={() => gated(() => { setProblem(null); setOpen(true); }, { reason: t('composer.signIn') })}>
        {t('composer.cta')}
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
        <DialogContent closeLabel={t('composer.close')}>
          <DialogHeader>
            <DialogTitle>{t('composer.title')}</DialogTitle>
            <DialogDescription>{sent ? t('composer.sent') : t('composer.intro')}</DialogDescription>
          </DialogHeader>

          {sent ? (
            <DialogFooter>
              <Button variant="outline" size="md" onClick={close}>{t('composer.close')}</Button>
              <Link href="/offers" className={buttonVariants({ size: 'md' })}>{t('composer.viewOffers')}</Link>
            </DialogFooter>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <label className="block space-y-1">
                <span className="text-sm font-medium">{t(isRent ? 'composer.amountRent' : 'composer.amountSale')}</span>
                <Input inputMode="decimal" required value={form.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '') })} aria-describedby="offer-band" />
                <span id="offer-band" className="block text-xs text-muted-foreground">
                  {t('composer.asking', { price: etb(asking.toFixed(2)), min: etb(band.min.toFixed(2)), max: etb(band.max.toFixed(2)) })}
                </span>
              </label>

              {isRent ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">{t('composer.moveIn')}</span>
                    <Input type="date" required min={today} max={lastMoveInDate(today)} value={form.moveIn} onChange={(e) => set({ moveIn: e.target.value })} />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">{t('composer.lease')}</span>
                    <Input type="number" required min={OFFER_LIMITS.leaseMonthsMin} max={OFFER_LIMITS.leaseMonthsMax} step={1} value={form.lease} onChange={(e) => set({ lease: e.target.value })} />
                  </label>
                </div>
              ) : (
                <label className="block space-y-1">
                  <span className="text-sm font-medium">{t('composer.financing')}</span>
                  <Textarea rows={2} maxLength={OFFER_LIMITS.financingNoteMax} className="resize-none" value={form.financing} onChange={(e) => set({ financing: e.target.value })} aria-describedby="financing-help" />
                  <span id="financing-help" className="block text-xs text-muted-foreground">{t('composer.financingHelp')}</span>
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-sm font-medium">{t('composer.message')}</span>
                <Textarea rows={3} maxLength={OFFER_LIMITS.messageMax} className="resize-none" value={form.message} onChange={(e) => set({ message: e.target.value })} />
              </label>

              <p className="text-xs text-muted-foreground">{t('composer.safety')}</p>
              {problem ? (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" size="md" disabled={pending} onClick={close}>{t('composer.close')}</Button>
                <Button type="submit" size="md" disabled={pending || !form.amount}>
                  {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  {pending ? t('composer.sending') : t('composer.submit')}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
