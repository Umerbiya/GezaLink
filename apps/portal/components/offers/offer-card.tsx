'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  acceptOfferAction,
  counterOfferAction,
  declineOfferAction,
  rescindOfferAction,
  withdrawOfferAction,
} from '@Gezalink/api/modules/engagement/actions';
import type { OfferCore, OfferView } from '@Gezalink/api/modules/engagement';
import { isOfferAmountInBand } from '@Gezalink/core-sdk/offers';
import { Link } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { etb, OFFER_STATUS_TONE, offerAmountBand, offerErrorKey } from '@/lib/offers';

type Mode = 'accept' | 'counter' | 'decline' | 'rescind' | null;
type Card = OfferCore & Partial<Pick<OfferView, 'listing' | 'counterpart'>>;

const TONE_VARIANT = { info: 'warning', success: 'success', neutral: 'muted', danger: 'deal' } as const;

/**
 * An offer, as the person looking at it should see it (S5.2, spec `engagement.md` §2). The card is rendered from the LIVE offer, so its
 * state and the buttons that apply are the server's (`offer.can`), never worked out here: accept, decline and counter belong to the side whose
 * turn it is, the seeker may withdraw, and an accepted offer can be cancelled while its listing is still under offer. Accepting and cancelling
 * an acceptance ask first, because each moves the listing (and accepting declines every other offer on it).
 *
 * One component for "My offers", "Offers received" and (S5.6) the card inside a thread: `listing` and `counterpart` are optional, and the
 * header shows them when they are there.
 */
export function OfferCard({ offer: initial, onChange }: { offer: Card; onChange?: (offer: OfferView) => void }) {
  const t = useTranslations('offers');
  const locale = useLocale();
  const [offer, setOffer] = useState<Card>(initial);
  const [mode, setMode] = useState<Mode>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const say = (key: string) => (t.has(key.replace(/^offers\./, '') as never) ? t(key.replace(/^offers\./, '') as never) : t('errors.generic'));
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Addis_Ababa' }).format(new Date(iso));
  const price = Number(offer.listing?.price ?? offer.asking_price);
  const band = offerAmountBand(price);
  const isRent = offer.purpose === 'rent';
  const open = offer.status === 'pending' || offer.status === 'countered';
  const countered = offer.counter_count > 0 && offer.status === 'countered';

  const finish = (res: { data: { offer: OfferView } | null; error: { code?: string; message?: string } | null }, done: string) => {
    if (res.error || !res.data) return setProblem(say(offerErrorKey(res.error)));
    setOffer(res.data.offer);
    setMode(null);
    setNote('');
    setAmount('');
    toast.success(t(`done.${done}` as never));
    onChange?.(res.data.offer);
  };

  const run = (fn: () => Promise<{ data: { offer: OfferView } | null; error: { code?: string; message?: string } | null }>, done: string) =>
    start(async () => {
      setProblem(null);
      finish(await fn(), done);
    });

  const sendCounter = () => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0 || !isOfferAmountInBand(price, n)) return setProblem(say('offers.errors.offer_amount_out_of_range'));
    run(() => counterOfferAction({ id: offer.id, amount: n, note: note.trim() || null }), 'countered');
  };

  const statusLabel = t(`status.${offer.status}` as never);
  const turn = open ? (offer.awaiting_me ? t('turn.yours') : t('turn.theirs', { name: offer.counterpart?.name ?? '' })) : null;

  return (
    <article className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-label={t(countered ? 'card.counterOf' : 'card.offerOf', { amount: etb(offer.amount) })}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {offer.listing ? (
            <Link href={`/listings/${offer.listing.id}`} className="block truncate text-sm font-semibold hover:underline">
              {offer.listing.title}
            </Link>
          ) : null}
          <ListingRefText value={offer.listing?.reference_number} />
          {offer.counterpart ? <p className="text-xs text-muted-foreground">{t('card.withName', { name: offer.counterpart.name })}</p> : null}
        </div>
        <Badge variant={TONE_VARIANT[OFFER_STATUS_TONE[offer.status]]}>{statusLabel}</Badge>
      </header>

      <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-2xl font-bold tabular-nums tracking-tight">{t(countered ? 'card.counterOf' : 'card.offerOf', { amount: etb(offer.amount) })}</p>
        <p className="text-sm text-muted-foreground tabular-nums">{t('card.asking', { amount: etb(offer.asking_price) })}</p>
      </div>

      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">{t(isRent ? 'card.amountRent' : 'card.amountSale')}</dt>
          <dd className="tabular-nums">ETB {etb(offer.amount)}</dd>
        </div>
        {isRent && offer.move_in_date ? (
          <div>
            <dt className="text-xs text-muted-foreground">{t('card.moveIn')}</dt>
            <dd>{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${offer.move_in_date}T00:00:00Z`))}</dd>
          </div>
        ) : null}
        {isRent && offer.lease_term_months ? (
          <div>
            <dt className="text-xs text-muted-foreground">{t('card.leaseTerm')}</dt>
            <dd>{t('card.months', { months: offer.lease_term_months })}</dd>
          </div>
        ) : null}
        {!isRent && offer.financing_note ? (
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">{t(offer.my_role === 'seeker' ? 'card.financingMine' : 'card.financing')}</dt>
            <dd className="whitespace-pre-line">{offer.financing_note}</dd>
          </div>
        ) : null}
        {offer.message ? (
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">{t('card.note')}</dt>
            <dd className="whitespace-pre-line">{offer.message}</dd>
          </div>
        ) : null}
        {offer.decline_reason && offer.status === 'declined' && !/^[a-z_]+$/.test(offer.decline_reason) ? (
          <div className="sm:col-span-2">
            <dd className="text-muted-foreground">{t('card.reason', { reason: offer.decline_reason })}</dd>
          </div>
        ) : null}
      </dl>

      {open ? (
        <p className="mt-3 text-xs text-muted-foreground">
          <span className={offer.awaiting_me ? 'font-semibold text-foreground' : undefined}>{turn}</span> · {t('card.expires', { date: date(offer.expires_at) })} · {t('card.counters', { used: offer.my_counters, cap: offer.counter_cap })}
        </p>
      ) : null}
      {offer.listing?.status === 'under_offer' && open ? <p className="mt-2 text-xs text-muted-foreground">{t('card.listingUnderOffer')}</p> : null}

      {problem ? (
        <Alert variant="destructive" role="alert" className="mt-3">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}

      {mode === 'accept' ? (
        <Panel>
          <p className="text-sm">{t('actions.acceptHelp')}</p>
          <Row>
            <Button size="md" disabled={pending} onClick={() => run(() => acceptOfferAction({ id: offer.id }), 'accepted')}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('actions.accept')}
            </Button>
            <Button size="md" variant="outline" disabled={pending} onClick={() => setMode(null)}>{t('actions.cancel')}</Button>
          </Row>
        </Panel>
      ) : null}

      {mode === 'counter' ? (
        <Panel>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('actions.newAmount')}</span>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} aria-describedby={`band-${offer.id}`} />
            <span id={`band-${offer.id}`} className="block text-xs text-muted-foreground">{t('actions.band', { min: etb(band.min.toFixed(2)), max: etb(band.max.toFixed(2)) })}</span>
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('actions.noteOptional')}</span>
            <Textarea value={note} rows={2} maxLength={500} className="resize-none" onChange={(e) => setNote(e.target.value)} />
          </label>
          <Row>
            <Button size="md" disabled={pending || !amount} onClick={sendCounter}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {pending ? t('actions.sending') : t('actions.send')}
            </Button>
            <Button size="md" variant="outline" disabled={pending} onClick={() => setMode(null)}>{t('actions.cancel')}</Button>
          </Row>
        </Panel>
      ) : null}

      {mode === 'decline' ? (
        <Panel>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('actions.reasonOptional')}</span>
            <Textarea value={note} rows={2} maxLength={300} className="resize-none" onChange={(e) => setNote(e.target.value)} />
          </label>
          <Row>
            <Button size="md" variant="destructive" disabled={pending} onClick={() => run(() => declineOfferAction({ id: offer.id, reason: note.trim() || null }), 'declined')}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('actions.confirmDecline')}
            </Button>
            <Button size="md" variant="outline" disabled={pending} onClick={() => setMode(null)}>{t('actions.cancel')}</Button>
          </Row>
        </Panel>
      ) : null}

      {mode === 'rescind' ? (
        <Panel>
          <p className="text-sm">{t('actions.rescindHelp')}</p>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('actions.noteOptional')}</span>
            <Textarea value={note} rows={2} maxLength={500} className="resize-none" onChange={(e) => setNote(e.target.value)} />
          </label>
          <Row>
            <Button size="md" variant="destructive" disabled={pending} onClick={() => run(() => rescindOfferAction({ id: offer.id, note: note.trim() || null }), 'rescinded')}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('actions.confirmRescind')}
            </Button>
            <Button size="md" variant="outline" disabled={pending} onClick={() => setMode(null)}>{t('actions.cancel')}</Button>
          </Row>
        </Panel>
      ) : null}

      {mode === null && (offer.can.accept || offer.can.counter || offer.can.decline || offer.can.withdraw || offer.can.rescind) ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {offer.can.accept ? <Button size="md" onClick={() => { setProblem(null); setMode('accept'); }}>{t('actions.accept')}</Button> : null}
          {offer.can.counter ? <Button size="md" variant="outline" onClick={() => { setProblem(null); setMode('counter'); }}>{t('actions.counter')}</Button> : null}
          {offer.can.decline ? <Button size="md" variant="outline" onClick={() => { setProblem(null); setNote(''); setMode('decline'); }}>{t('actions.decline')}</Button> : null}
          {offer.can.withdraw ? (
            <Button size="md" variant="ghost" disabled={pending} onClick={() => run(() => withdrawOfferAction({ id: offer.id }), 'withdrawn')}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('actions.withdraw')}
            </Button>
          ) : null}
          {offer.can.rescind ? <Button size="md" variant="outline" onClick={() => { setProblem(null); setNote(''); setMode('rescind'); }}>{t('actions.rescind')}</Button> : null}
        </div>
      ) : null}
    </article>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return <div className="mt-4 space-y-3 rounded-xl border border-border bg-muted/40 p-4">{children}</div>;
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}
