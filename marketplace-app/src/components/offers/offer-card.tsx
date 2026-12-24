import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatShortDate, formatRelativeTime } from '@/lib/date';
import { offerErrorMessage } from '@/lib/offer-errors';
import { etb, isOfferAmountInBandFor, isOpen, offerAmountBand, STATUS_TONE, TONE_CLASSES } from '@/lib/offers';
import { useTranslation } from '@/providers/locale-provider';
import { acceptOffer, counterOffer, declineOffer, rescindOffer, withdrawOffer, type OfferView } from '@/services/api/offers-repo';

type Mode = 'counter' | null;

/**
 * An offer as the person looking at it should see it (S5.2). The buttons are the server's answer (`offer.can`): accept, decline and counter
 * belong to the side whose turn it is, the seeker may withdraw, and an accepted offer can be cancelled while its listing is under offer.
 * Accepting and cancelling an acceptance ask first, because each moves the listing (and accepting declines every other offer on it).
 */
export function OfferCard({
  offer: initial,
  onChange,
  onPress,
  showListing = true,
}: {
  offer: OfferView;
  onChange?: (offer: OfferView) => void;
  /** Opens the offer's own screen; omitted on that screen. */
  onPress?: () => void;
  showListing?: boolean;
}) {
  const { t } = useTranslation();
  const [offer, setOffer] = useState(initial);
  const [mode, setMode] = useState<Mode>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  const tone = TONE_CLASSES[STATUS_TONE[offer.status]];
  const open = isOpen(offer.status);
  const isRent = offer.purpose === 'rent';
  const countered = offer.counter_count > 0 && offer.status === 'countered';
  const band = offerAmountBand(Number(offer.listing.price));

  const apply = (next: OfferView, done: string) => {
    setOffer(next);
    setMode(null);
    setAmount('');
    setNote('');
    Alert.alert(t(`offer.done.${done}` as never));
    onChange?.(next);
  };

  const run = async (fn: () => Promise<OfferView>, done: string) => {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      apply(await fn(), done);
    } catch (err) {
      setProblem(offerErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const confirm = (title: string, body: string, confirmLabel: string, fn: () => void, destructive = false) =>
    Alert.alert(title, body, [
      { text: t('offer.action.cancel'), style: 'cancel' },
      { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: fn },
    ]);

  const sendCounter = () => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0 || !isOfferAmountInBandFor(Number(offer.listing.price), n)) return setProblem(offerErrorMessage({ message: 'offer_amount_out_of_range' }, t));
    void run(() => counterOffer(offer.id, n, note), 'countered');
  };

  const months = offer.lease_term_months;
  const body = (
    <View className="gap-3">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1 gap-0.5">
          {showListing ? (
            <Body className="font-semibold" numberOfLines={1}>
              {offer.listing.title}
            </Body>
          ) : null}
          {showListing ? <Caption selectable className="text-ink-muted">{offer.listing.reference_number}</Caption> : null}
          <Caption className="text-ink-muted">{t('offer.card.withName', { name: offer.counterpart.name })}</Caption>
        </View>
        <View className={cn('rounded-pill px-2.5 py-1', tone.bg)}>
          <Caption className={cn('font-semibold', tone.text)}>{t(`offer.status.${offer.status}` as never)}</Caption>
        </View>
      </View>

      <View className="gap-0.5">
        <Body className="text-[22px] font-bold">{t(countered ? 'offer.card.counterOf' : 'offer.card.offerOf', { amount: etb(offer.amount) })}</Body>
        <Caption className="text-ink-muted">{t('offer.card.asking', { amount: etb(offer.asking_price) })}</Caption>
      </View>

      <View className="gap-1">
        {isRent && offer.move_in_date ? (
          <Caption>
            {t('offer.card.moveIn')}: {formatShortDate(offer.move_in_date)}
          </Caption>
        ) : null}
        {isRent && months ? (
          <Caption>
            {t('offer.card.leaseTerm')}: {t(months === 1 ? 'offer.card.month' : 'offer.card.months', { months })}
          </Caption>
        ) : null}
        {!isRent && offer.financing_note ? (
          <Caption>
            {t(offer.my_role === 'seeker' ? 'offer.card.financingMine' : 'offer.card.financing')}: {offer.financing_note}
          </Caption>
        ) : null}
        {offer.message ? (
          <Caption>
            {t('offer.card.note')}: {offer.message}
          </Caption>
        ) : null}
        {offer.status === 'declined' && offer.decline_reason && !/^[a-z_]+$/.test(offer.decline_reason) ? (
          <Caption className="text-ink-muted">{t('offer.card.reason', { reason: offer.decline_reason })}</Caption>
        ) : null}
      </View>

      {open ? (
        <Caption className="text-ink-muted">
          {offer.awaiting_me ? t('offer.turn.yours') : t('offer.turn.theirs', { name: offer.counterpart.name })} ·{' '}
          {t('offer.card.expires', { date: formatRelativeTime(Date.parse(offer.expires_at)) })} ·{' '}
          {t('offer.card.counters', { used: offer.my_counters, cap: offer.counter_cap })}
        </Caption>
      ) : null}
      {open && offer.listing.status === 'under_offer' ? <Caption className="text-ink-muted">{t('offer.card.listingUnderOffer')}</Caption> : null}
    </View>
  );

  return (
    <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
      {onPress ? (
        <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}>
          {body}
        </Pressable>
      ) : (
        body
      )}

      {problem ? <Caption className="text-danger">{problem}</Caption> : null}

      {mode === 'counter' ? (
        <View className="gap-3 rounded-field bg-brand-tint/40 p-3">
          <InputField label={t('offer.action.newAmount')} keyboardType="decimal-pad" value={amount} onChangeText={(v) => setAmount(v.replace(/[^0-9.]/g, ''))} />
          <Caption className="text-ink-muted">{t('offer.action.band', { min: etb(band.min.toFixed(2)), max: etb(band.max.toFixed(2)) })}</Caption>
          <InputField label={t('offer.action.noteOptional')} value={note} maxLength={500} onChangeText={setNote} multiline />
          <View className="flex-row gap-2">
            <Button label={t('offer.action.send')} loading={busy} disabled={!amount} onPress={sendCounter} />
            <Button label={t('offer.action.cancel')} variant="ghost" disabled={busy} onPress={() => setMode(null)} />
          </View>
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          {offer.can.accept ? (
            <Button
              label={t('offer.action.accept')}
              loading={busy}
              onPress={() => confirm(t('offer.action.accept'), t('offer.action.acceptHelp'), t('offer.action.accept'), () => void run(async () => (await acceptOffer(offer.id)).offer, 'accepted'))}
            />
          ) : null}
          {offer.can.counter ? <Button label={t('offer.action.counter')} variant="secondary" disabled={busy} onPress={() => { setProblem(undefined); setMode('counter'); }} /> : null}
          {offer.can.decline ? (
            <Button
              label={t('offer.action.decline')}
              variant="ghost"
              disabled={busy}
              onPress={() => confirm(t('offer.action.decline'), t('offer.action.confirmDecline'), t('offer.action.confirmDecline'), () => void run(() => declineOffer(offer.id), 'declined'), true)}
            />
          ) : null}
          {offer.can.withdraw ? (
            <Button
              label={t('offer.action.withdraw')}
              variant="ghost"
              disabled={busy}
              onPress={() => confirm(t('offer.action.withdraw'), t('offer.action.withdraw'), t('offer.action.withdraw'), () => void run(() => withdrawOffer(offer.id), 'withdrawn'), true)}
            />
          ) : null}
          {offer.can.rescind ? (
            <Button
              label={t('offer.action.rescind')}
              variant="secondary"
              disabled={busy}
              onPress={() => confirm(t('offer.action.rescind'), t('offer.action.rescindHelp'), t('offer.action.confirmRescind'), () => void run(() => rescindOffer(offer.id), 'rescinded'), true)}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
