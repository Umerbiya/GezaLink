import { CalendarDays, Check, ChevronLeft, ChevronRight, Minus, PawPrint, Plus, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatShortDate, toISODate } from '@/lib/date';
import { cn } from '@/lib/cn';
import { formatAmount, groupThousands } from '@/lib/format';
import { friendlyOfferError, submitOffer } from '@/services/supabase/offers-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { OccupantType } from '@/types/offer';

export interface OfferSheetProps {
  listingId: string;
  listingPrice: number;
  /** Rentals show lease-duration input; sales hide it. */
  isRent: boolean;
  onClose: () => void;
  onSubmitted: (offerId: string) => void;
}

/** Anti-joke-offer floor mirrored from the server (submit_offer). Kept generic in
 *  the UI copy so tenants don't anchor on an exact figure. */
const MIN_OFFER_FRACTION = 0.5;

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const OCCUPANT_TYPES: { key: OccupantType; label: string }[] = [
  { key: 'family', label: 'Family' },
  { key: 'individual', label: 'Individual' },
  { key: 'students', label: 'Students' },
  { key: 'company', label: 'Company' },
  { key: 'other', label: 'Other' },
];

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cn(
        'rounded-pill border px-4 py-2',
        active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
      )}
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      <Body className={cn('text-[13px] font-medium', active ? 'text-white' : 'text-ink-secondary')}>
        {label}
      </Body>
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-2.5">
      <Caption className="uppercase tracking-widest text-ink-muted">{title}</Caption>
      {children}
    </View>
  );
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Dependency-free month calendar in range mode. Tapping picks the start, then the
 * end (a tap before the start restarts the range). Dates before today are
 * disabled. The calendar stays open — selecting a day never dismisses it.
 */
function RangeCalendar({
  start,
  end,
  onSelect,
}: {
  start: Date | null;
  end: Date | null;
  onSelect: (d: Date) => void;
}) {
  const colors = useThemeColors();
  const today = useMemo(() => startOfDay(new Date()), []);
  const [view, setView] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));

  const year = view.getFullYear();
  const month = view.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();
  const atCurrentMonth = year === today.getFullYear() && month === today.getMonth();

  const cells: (number | null)[] = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);

  return (
    <View className="gap-2 rounded-field border border-card-border bg-card-bg p-3">
      <View className="flex-row items-center justify-between">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          disabled={atCurrentMonth}
          onPress={() => setView(new Date(year, month - 1, 1))}
          hitSlop={8}
          className={cn('h-8 w-8 items-center justify-center rounded-full', atCurrentMonth && 'opacity-30')}
        >
          <ChevronLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
        <Body className="font-semibold">
          {MONTH_NAMES[month]} {year}
        </Body>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          onPress={() => setView(new Date(year, month + 1, 1))}
          hitSlop={8}
          className="h-8 w-8 items-center justify-center rounded-full"
        >
          <ChevronRight size={20} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
      </View>

      <View className="flex-row">
        {WEEKDAY_LABELS.map((w) => (
          <View key={w} className="items-center" style={{ width: `${100 / 7}%` }}>
            <Caption className="text-ink-muted">{w}</Caption>
          </View>
        ))}
      </View>

      <View className="flex-row flex-wrap">
        {cells.map((d, i) => {
          if (d == null) return <View key={`b${i}`} className="h-9" style={{ width: `${100 / 7}%` }} />;
          const date = new Date(year, month, d);
          const disabled = date < today;
          const isStart = !!start && sameDay(date, start);
          const isEnd = !!end && sameDay(date, end);
          const inRange = !!start && !!end && date > start && date < end;
          const endpoint = isStart || isEnd;
          return (
            <Pressable
              key={`d${d}`}
              accessibilityRole="button"
              accessibilityState={{ selected: endpoint || inRange, disabled }}
              disabled={disabled}
              onPress={() => onSelect(date)}
              className="h-9 items-center justify-center"
              style={{ width: `${100 / 7}%` }}
            >
              <View
                className={cn(
                  'h-8 w-8 items-center justify-center rounded-full',
                  endpoint && 'bg-brand-primary',
                  inRange && 'bg-brand-tint',
                )}
              >
                <Body
                  className={cn(
                    'text-[13px]',
                    endpoint ? 'font-semibold text-white' : disabled ? 'text-ink-muted opacity-40' : 'text-ink',
                  )}
                >
                  {d}
                </Body>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function OfferSheet({ listingId, listingPrice, isRent, onClose, onSubmitted }: OfferSheetProps) {
  const colors = useThemeColors();
  const minOffer = Math.round(listingPrice * MIN_OFFER_FRACTION);

  const [amountText, setAmountText] = useState('');
  const [occupants, setOccupants] = useState(1);
  const [rangeStart, setRangeStart] = useState<Date | null>(null);
  const [rangeEnd, setRangeEnd] = useState<Date | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [occupantType, setOccupantType] = useState<OccupantType | undefined>(undefined);
  const [leaseText, setLeaseText] = useState('');
  const [hasPets, setHasPets] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // `amountText` holds the raw digit string (kept intact for submission, never
  // round-tripped through a float). `amount` is a numeric parse used only for the
  // local min-offer validation gate; the RPC re-validates server-side.
  const amount = Number(amountText);
  const amountValid = amount >= minOffer;
  const showLowError = amountText.length > 0 && amount > 0 && amount < minOffer;

  const moveInValid = !!rangeStart && !!rangeEnd;

  const leaseMonths = Number(leaseText.replace(/[^0-9]/g, ''));
  const leaseInvalid = isRent && leaseText.length > 0 && leaseMonths < 1;
  const effectiveLease: number | null = isRent && leaseMonths >= 1 ? leaseMonths : null;

  const canSubmit = amountValid && moveInValid && !leaseInvalid;

  const selectDay = (d: Date) => {
    if (!rangeStart || rangeEnd) {
      setRangeStart(d);
      setRangeEnd(null);
    } else if (d < rangeStart) {
      setRangeStart(d);
    } else {
      setRangeEnd(d);
    }
  };

  const rangeCaption = !rangeStart
    ? 'Pick your earliest and latest move-in dates.'
    : !rangeEnd
      ? `From ${formatShortDate(toISODate(rangeStart))} — now pick the latest date.`
      : `Move-in between ${formatShortDate(toISODate(rangeStart))} and ${formatShortDate(toISODate(rangeEnd))}.`;

  const submit = async () => {
    if (!canSubmit || submitting || !rangeStart || !rangeEnd) return;
    setSubmitting(true);
    try {
      const offerId = await submitOffer({
        listingId,
        amount: amountText,
        occupantCount: occupants,
        moveInDate: toISODate(rangeStart),
        moveInEndDate: toISODate(rangeEnd),
        leaseDurationMonths: effectiveLease,
        occupantType: occupantType ?? null,
        hasPets,
      });
      onSubmitted(offerId);
    } catch (err) {
      Alert.alert('Offer not sent', friendlyOfferError(err));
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
              <Heading level="h3">Send an offer</Heading>
              <IconButton
                accessibilityLabel="Close"
                onPress={onClose}
                icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
              />
            </View>

            <FormScrollView
              contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, gap: 20 }}
            >
              <Section title={`Offer amount (ETB)${isRent ? ' / month' : ''}`}>
                <InputField
                  label="Your offer"
                  keyboardType="number-pad"
                  value={amountText ? formatAmount(amountText) : ''}
                  onChangeText={(txt) => setAmountText(txt.replace(/[^0-9]/g, ''))}
                  error={showLowError ? 'This offer is too low. Please offer a more reasonable amount.' : undefined}
                />
                <Caption className="text-ink-muted">
                  Asking price: {groupThousands(listingPrice)} ETB{isRent ? '/mo' : ''}
                </Caption>
              </Section>

              <Section title="Number of occupants">
                <View className="flex-row items-center gap-4 self-start rounded-field border border-card-border bg-card-bg px-2 py-1.5">
                  <IconButton
                    accessibilityLabel="Fewer occupants"
                    onPress={() => setOccupants((n) => Math.max(1, n - 1))}
                    icon={<Minus size={18} color={colors.ink.DEFAULT} strokeWidth={2} />}
                  />
                  <Body className="min-w-[24px] text-center text-[17px] font-bold">{occupants}</Body>
                  <IconButton
                    accessibilityLabel="More occupants"
                    onPress={() => setOccupants((n) => Math.min(50, n + 1))}
                    icon={<Plus size={18} color={colors.ink.DEFAULT} strokeWidth={2} />}
                  />
                </View>
              </Section>

              <Section title="Preferred move-in window">
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setCalendarOpen(true)}
                  className="h-14 flex-row items-center justify-between rounded-field border border-card-border bg-card-bg px-4"
                  style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
                >
                  <Body className={cn('text-[15px]', rangeStart && rangeEnd ? 'text-ink' : 'text-ink-muted')}>
                    {rangeStart && rangeEnd
                      ? `${formatShortDate(toISODate(rangeStart))} – ${formatShortDate(toISODate(rangeEnd))}`
                      : 'Select move-in window'}
                  </Body>
                  <CalendarDays size={18} color={colors.ink.muted} strokeWidth={2} />
                </Pressable>
              </Section>

              {isRent ? (
                <Section title="Lease duration (months)">
                  <InputField
                    label="Number of months"
                    keyboardType="number-pad"
                    value={leaseText}
                    onChangeText={(txt) => setLeaseText(txt.replace(/[^0-9]/g, ''))}
                    error={leaseInvalid ? 'Enter at least 1 month.' : undefined}
                  />
                </Section>
              ) : null}

              <Section title="Who will live here">
                <View className="flex-row flex-wrap gap-2">
                  {OCCUPANT_TYPES.map((o) => (
                    <Chip
                      key={o.key}
                      label={o.label}
                      active={occupantType === o.key}
                      onPress={() => setOccupantType((cur) => (cur === o.key ? undefined : o.key))}
                    />
                  ))}
                </View>
              </Section>

              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: hasPets }}
                onPress={() => setHasPets((p) => !p)}
                className="flex-row items-center gap-3 rounded-field border border-card-border bg-card-bg px-4 py-3.5"
                style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
              >
                <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
                  <PawPrint size={18} color={colors.brand.primary} strokeWidth={2} />
                </View>
                <Body className="flex-1 font-medium">I have pets</Body>
                <View
                  className={cn(
                    'h-6 w-6 items-center justify-center rounded-md border',
                    hasPets ? 'border-brand-primary bg-brand-primary' : 'border-card-border',
                  )}
                >
                  {hasPets ? <Check size={15} color={colors.white} strokeWidth={3} /> : null}
                </View>
              </Pressable>

              <Caption className="text-ink-muted">
                Offers keep your contact private until one is accepted — everything stays on Gezalink.
              </Caption>

              <Button
                label="Send offer"
                size="lg"
                loading={submitting}
                disabled={!canSubmit}
                onPress={submit}
              />
            </FormScrollView>
          </View>

          {/* Move-in calendar — opens on demand; tapping the backdrop dismisses it,
              while selecting dates keeps it open. */}
          <Modal
            visible={calendarOpen}
            transparent
            animationType="fade"
            onRequestClose={() => setCalendarOpen(false)}
          >
            <Pressable
              className="flex-1 justify-center bg-black/50 px-6"
              onPress={() => setCalendarOpen(false)}
            >
              <Pressable className="gap-3 rounded-card bg-neutral-bg p-4" onPress={() => {}}>
                <View className="flex-row items-center justify-between">
                  <Heading level="h3">Move-in window</Heading>
                  <IconButton
                    accessibilityLabel="Close"
                    onPress={() => setCalendarOpen(false)}
                    icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
                  />
                </View>
                <RangeCalendar start={rangeStart} end={rangeEnd} onSelect={selectDay} />
                <Caption className="text-ink-muted">{rangeCaption}</Caption>
                <Button label="Done" onPress={() => setCalendarOpen(false)} />
              </Pressable>
            </Pressable>
          </Modal>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
