import { CalendarDays, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { DayCalendar } from '@/components/offers/day-calendar';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { addDays, formatShortDate, toISODate } from '@/lib/date';
import { offerErrorMessage } from '@/lib/offer-errors';
import { etb, OFFER_LIMITS, offerAmountBand, todayInAddis, validateOfferDraft } from '@/lib/offers';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { submitOffer } from '@/services/api/offers-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * "Make an offer" (S5.2, spec `engagement.md` §2, decision Q7): a rent offer is the monthly rent, a move-in date and a lease term; a sale
 * offer is the price and an optional financing note. The band (-50% to +20% of the asking price) is shown first and checked with the same rule
 * the server applies, so a typo is caught before the round trip; the server is the authority and its reason is shown when it disagrees.
 * Nothing here reveals a phone number: the two sides talk in the thread.
 */
export function OfferComposerSheet({
  listingId,
  price,
  isRent,
  onClose,
  onSubmitted,
}: {
  listingId: string;
  /** The asking price in ETB (per month for a rent listing). */
  price: number;
  isRent: boolean;
  onClose: () => void;
  onSubmitted: (offerId: string) => void;
}) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const band = useMemo(() => offerAmountBand(price), [price]);
  const maxDate = useMemo(() => addDays(new Date(), OFFER_LIMITS.moveInMaxDays - 1), []);

  const [amountText, setAmountText] = useState('');
  const [moveIn, setMoveIn] = useState<Date | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [leaseText, setLeaseText] = useState('12');
  const [financing, setFinancing] = useState('');
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);

  const amount = Number(amountText);
  const lease = Number(leaseText.replace(/[^0-9]/g, ''));

  const submit = async () => {
    if (submitting) return;
    const bad = validateOfferDraft({
      purpose: isRent ? 'rent' : 'sale',
      price,
      amount,
      moveInDate: isRent && moveIn ? toISODate(moveIn) : null,
      leaseTermMonths: isRent ? lease : null,
      financingNote: isRent ? null : financing,
      message,
      today: todayInAddis(),
    });
    if (bad) return setProblem(offerErrorMessage({ message: bad }, t));
    setProblem(undefined);
    setSubmitting(true);
    try {
      const { offer } = await submitOffer({
        listingId,
        amount,
        move_in_date: isRent && moveIn ? toISODate(moveIn) : null,
        lease_term_months: isRent ? lease : null,
        financing_note: !isRent && financing.trim() ? financing.trim() : null,
        message: message.trim() || null,
      });
      Alert.alert(t('offer.composer.sent'));
      onSubmitted(offer.id);
    } catch (err) {
      setProblem(offerErrorMessage(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 justify-end bg-black/40">
          <View className="max-h-[92%] rounded-t-card bg-neutral-bg pb-8">
            <View className="items-center pt-3">
              <View className="h-1 w-10 rounded-full bg-card-border" />
            </View>
            <View className="flex-row items-center justify-between px-5 pb-1 pt-3">
              <Heading level="h3">{t('offer.composer.title')}</Heading>
              <IconButton
                accessibilityLabel={t('offer.composer.close')}
                onPress={onClose}
                icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
              />
            </View>

            <FormScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, gap: 20 }}>
              <Caption className="text-ink-muted">{t('offer.composer.intro')}</Caption>

              <View className="gap-2">
                <InputField
                  label={t(isRent ? 'offer.composer.amountRent' : 'offer.composer.amountSale')}
                  keyboardType="decimal-pad"
                  value={amountText}
                  onChangeText={(txt) => setAmountText(txt.replace(/[^0-9.]/g, ''))}
                />
                <Caption className="text-ink-muted">
                  {t('offer.composer.asking', { price: etb(price.toFixed(2)), min: etb(band.min.toFixed(2)), max: etb(band.max.toFixed(2)) })}
                </Caption>
              </View>

              {isRent ? (
                <>
                  <View className="gap-2">
                    <Caption className="uppercase tracking-widest text-ink-muted">{t('offer.composer.moveIn')}</Caption>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setCalendarOpen(true)}
                      className="h-14 flex-row items-center justify-between rounded-field border border-card-border bg-card-bg px-4"
                      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
                    >
                      <Body className={cn('text-[15px]', moveIn ? 'text-ink' : 'text-ink-muted')}>
                        {moveIn ? formatShortDate(toISODate(moveIn)) : t('offer.composer.pickDate')}
                      </Body>
                      <CalendarDays size={18} color={colors.ink.muted} strokeWidth={2} />
                    </Pressable>
                  </View>
                  <InputField
                    label={t('offer.composer.lease')}
                    keyboardType="number-pad"
                    value={leaseText}
                    onChangeText={(txt) => setLeaseText(txt.replace(/[^0-9]/g, ''))}
                  />
                </>
              ) : (
                <View className="gap-2">
                  <InputField
                    label={t('offer.composer.financing')}
                    value={financing}
                    maxLength={OFFER_LIMITS.financingNoteMax}
                    onChangeText={setFinancing}
                    multiline
                  />
                  <Caption className="text-ink-muted">{t('offer.composer.financingHelp')}</Caption>
                </View>
              )}

              <InputField
                label={t('offer.composer.message')}
                value={message}
                maxLength={OFFER_LIMITS.messageMax}
                onChangeText={setMessage}
                multiline
              />

              <Caption className="text-ink-muted">{t('offer.composer.safety')}</Caption>
              {problem ? <Caption className="text-danger">{problem}</Caption> : null}

              <Button label={t('offer.composer.submit')} size="lg" loading={submitting} disabled={!amountText} onPress={submit} />
            </FormScrollView>
          </View>

          <Modal visible={calendarOpen} transparent animationType="fade" onRequestClose={() => setCalendarOpen(false)}>
            <Pressable className="flex-1 justify-center bg-black/50 px-6" onPress={() => setCalendarOpen(false)}>
              <Pressable className="gap-3 rounded-card bg-neutral-bg p-4" onPress={() => {}}>
                <View className="flex-row items-center justify-between">
                  <Heading level="h3">{t('offer.composer.calendarTitle' as MessageKey)}</Heading>
                  <IconButton
                    accessibilityLabel={t('offer.composer.close')}
                    onPress={() => setCalendarOpen(false)}
                    icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
                  />
                </View>
                <DayCalendar
                  selected={moveIn}
                  maxDate={maxDate}
                  onSelect={(d) => {
                    setMoveIn(d);
                    setCalendarOpen(false);
                  }}
                />
              </Pressable>
            </Pressable>
          </Modal>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
