import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, CalendarDays, Check, PawPrint, Phone, Users, X } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AdvisorCard } from '@/components/advisor-card';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatRelativeTime, formatShortDate } from '@/lib/date';
import { formatAmount } from '@/lib/format';
import { createContactAttempt } from '@/services/contact';
import {
  fetchOfferContact,
  fetchOfferThread,
  friendlyOfferError,
  reportFallThrough,
  respondToOffer,
  withdrawOffer,
} from '@/services/api/offers-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { OccupantType, OfferContact, OfferEvent, OfferStatus, OfferThread } from '@/types/offer';

const MIN_OFFER_FRACTION = 0.5;

const OCCUPANT_LABELS: Record<OccupantType, string> = {
  family: 'Family',
  individual: 'Individual',
  students: 'Students',
  company: 'Company',
  other: 'Other',
};

function statusLabel(status: OfferStatus, isMyTurn: boolean): string {
  switch (status) {
    case 'awaiting_owner':
    case 'awaiting_tenant':
      return isMyTurn ? 'Your turn' : 'With the owner';
    case 'accepted':
      return 'Accepted';
    case 'declined':
      return 'Declined';
    case 'withdrawn':
      return 'Withdrawn';
    case 'auto_declined':
      return 'Closed';
    case 'fell_through':
      return 'Fell through';
    case 'expired':
      return 'Expired';
  }
}

function statusClasses(status: OfferStatus, isMyTurn: boolean): string {
  if (status === 'accepted') return 'bg-brand-primary text-white';
  if (status === 'awaiting_owner' || status === 'awaiting_tenant') {
    return isMyTurn ? 'bg-gold-bg text-gold' : 'bg-card-border text-ink-secondary';
  }
  return 'bg-card-border text-ink-secondary';
}

function eventLine(ev: OfferEvent, viewerRole: OfferThread['viewerRole'], tenantName: string): string {
  const who = ev.actorRole === viewerRole ? 'You' : ev.actorRole === 'tenant' ? tenantName : 'The owner';
  const amount = ev.amount != null ? `${formatAmount(ev.amount)} ETB` : '';
  switch (ev.type) {
    case 'offer':
      return `${who} offered ${amount}`;
    case 'counter':
      return `${who} countered at ${amount}`;
    case 'accept':
      return `${who} accepted the offer`;
    case 'decline':
      return `${who} declined the offer`;
    case 'withdraw':
      return `${who} withdrew the offer`;
    case 'auto_decline':
      return 'Offer closed — another offer was accepted';
    case 'fell_through':
      return `${who} reported the arrangement fell through`;
  }
}

function SummaryRow({ icon: Icon, label }: { icon: typeof Users; label: string }) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-2.5">
      <Icon size={16} color={colors.ink.muted} strokeWidth={2} />
      <Body className="text-[14px]">{label}</Body>
    </View>
  );
}

export default function OfferThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();

  const [thread, setThread] = useState<OfferThread | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [countering, setCountering] = useState(false);
  const [counterText, setCounterText] = useState('');
  const [contact, setContact] = useState<OfferContact | null>(null);

  const load = useCallback(async () => {
    if (typeof id !== 'string') return;
    try {
      const t = await fetchOfferThread(id);
      setThread(t);
    } catch {
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Contact routing unlocks once accepted.
  useEffect(() => {
    if (thread?.status === 'accepted' && typeof id === 'string' && !contact) {
      fetchOfferContact(id).then(setContact).catch(() => {});
    }
  }, [thread?.status, id, contact]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-neutral-bg">
        <ActivityIndicator color={colors.brand.primary} />
      </View>
    );
  }

  if (notFound || !thread) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 items-center justify-center gap-4 bg-neutral-bg p-8">
        <Body className="font-semibold">This offer is no longer available.</Body>
        <Button label="Go back" variant="secondary" onPress={() => router.back()} />
      </SafeAreaView>
    );
  }

  const isMyTurn =
    (thread.status === 'awaiting_owner' && thread.viewerRole === 'owner') ||
    (thread.status === 'awaiting_tenant' && thread.viewerRole === 'tenant');
  const canWithdraw = thread.viewerRole === 'tenant' && thread.status === 'awaiting_owner';
  // Managed (high-value) listings give the buyer a named advisor. Show it during
  // the live negotiation so the buyer never sees a passive "waiting" void.
  const showAdvisor =
    thread.isHighValue &&
    thread.viewerRole === 'tenant' &&
    (thread.status === 'awaiting_owner' || thread.status === 'awaiting_tenant');
  const advisorFirstName = thread.advisorName?.trim().split(/\s+/)[0] ?? 'Your advisor';
  const advisorSubtitle =
    thread.status === 'awaiting_owner'
      ? `${advisorFirstName} is following up with the owner on your offer — you don't need to contact anyone.`
      : `${advisorFirstName} is here to help. Review the owner's response below.`;
  // Local validation gate only — the amount submitted to the RPC stays the raw
  // digit string (counterText); the server re-validates against the listing price.
  const minOffer = Math.round(Number(thread.listingPrice) * MIN_OFFER_FRACTION);
  const counterValid = Number(counterText) >= minOffer;

  const runAction = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      setCountering(false);
      setCounterText('');
      await load();
    } catch (err) {
      Alert.alert('Something went wrong', friendlyOfferError(err));
    } finally {
      setBusy(false);
    }
  };

  const confirm = (title: string, message: string, onYes: () => void) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Confirm', onPress: onYes },
    ]);

  const openContactCall = async () => {
    if (!contact) return;
    if (contact.mode === 'direct') {
      Linking.openURL(`tel:${contact.phone}`).catch(() => {});
    } else {
      // Managed listing — route through the call center (records a ContactAttempt).
      const res = await createContactAttempt(thread.listingId);
      Linking.openURL(`tel:${res.callCenterPhone}`).catch(() => {});
    }
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 border-b border-card-border bg-card-bg px-4 pb-3 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          className="bg-neutral-bg"
          icon={<ArrowLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">Negotiation</Heading>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 40 }}>
        {/* Header card */}
        <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/listing/[id]', params: { id: thread.listingId } })}
          >
            <Body className="font-semibold" numberOfLines={2}>
              {thread.listingTitle}
            </Body>
          </Pressable>
          <View className="flex-row items-end justify-between">
            <View>
              <Caption className="text-ink-muted">Current offer</Caption>
              <Heading level="h2" className="text-brand-dark">
                {formatAmount(thread.currentAmount)} ETB
              </Heading>
              <Caption className="text-ink-muted">
                Asking {formatAmount(thread.listingPrice)} ETB
              </Caption>
            </View>
            <View className={cn('self-start rounded-pill px-3 py-1', statusClasses(thread.status, isMyTurn).split(' ')[0])}>
              <Caption className={cn('font-semibold', statusClasses(thread.status, isMyTurn).split(' ').slice(1).join(' '))}>
                {statusLabel(thread.status, isMyTurn)}
              </Caption>
            </View>
          </View>

          {/* Structured detail */}
          <View className="gap-2 border-t border-card-border pt-3">
            {thread.viewerRole === 'owner' ? (
              <SummaryRow icon={Users} label={`From ${thread.tenantName}`} />
            ) : null}
            <SummaryRow icon={Users} label={`${thread.occupantCount} occupant${thread.occupantCount === 1 ? '' : 's'}${thread.occupantType ? ` · ${OCCUPANT_LABELS[thread.occupantType]}` : ''}`} />
            <SummaryRow
              icon={CalendarDays}
              label={`${
                thread.moveInEndDate
                  ? `Move-in ${formatShortDate(thread.moveInDate)} – ${formatShortDate(thread.moveInEndDate)}`
                  : `Move-in ${formatShortDate(thread.moveInDate)}`
              }${thread.leaseDurationMonths ? ` · ${thread.leaseDurationMonths}-month lease` : ''}`}
            />
            {thread.hasPets ? <SummaryRow icon={PawPrint} label="Has pets" /> : null}
          </View>
        </View>

        {/* Your advisor (managed listings, during negotiation) */}
        {showAdvisor ? <AdvisorCard name={thread.advisorName} subtitle={advisorSubtitle} /> : null}

        {/* Contact card (after acceptance) */}
        {thread.status === 'accepted' ? (
          <View className="gap-3 rounded-card border border-brand-primary bg-brand-tint p-4">
            <View className="flex-row items-center gap-2">
              <Check size={16} color={colors.brand.primary} strokeWidth={2.5} />
              <Body className="font-semibold text-brand-dark">Offer accepted</Body>
            </View>
            {contact?.mode === 'direct' ? (
              <>
                <Caption className="text-ink-secondary">
                  You can now contact {contact.name} directly to arrange the viewing.
                </Caption>
                <Button
                  label={`Call ${contact.name}`}
                  leftIcon={<Phone size={17} color={colors.white} strokeWidth={2} />}
                  onPress={openContactCall}
                />
              </>
            ) : contact?.mode === 'call_center' ? (
              <>
                <Caption className="text-ink-secondary">
                  {contact.advisorName?.trim()
                    ? `${contact.advisorName.trim().split(/\s+/)[0]} is arranging your viewing — confirming availability with the owner and scheduling a time. You'll receive a confirmation here. No need to contact the owner directly.`
                    : 'Your GezaLink advisor is arranging your viewing — confirming availability with the owner and scheduling a time. You’ll receive a confirmation here.'}
                </Caption>
                <Button
                  label="Call your advisor"
                  leftIcon={<Phone size={17} color={colors.white} strokeWidth={2} />}
                  onPress={openContactCall}
                />
              </>
            ) : (
              <ActivityIndicator color={colors.brand.primary} />
            )}

            {/* Fall-through — either party can report that an accepted arrangement
                collapsed before the lease. Distinct from a decline; reopens the listing. */}
            <Pressable
              accessibilityRole="button"
              className="border-t border-brand-primary/20 pt-3"
              onPress={() =>
                confirm(
                  'Report fall-through',
                  thread.isHighValue
                    ? "Let us know the arrangement fell through — your GezaLink advisor will follow up and re-list the property. This isn't a rejection of anyone's terms."
                    : "Let us know the arrangement fell through. The listing reopens for new offers. This isn't a rejection of anyone's terms.",
                  () => void runAction(() => reportFallThrough(thread.id)),
                )
              }
            >
              <Caption className="text-center font-semibold text-ink-secondary underline">
                The arrangement fell through
              </Caption>
            </Pressable>
          </View>
        ) : null}

        {/* Fall-through notice (terminal) */}
        {thread.status === 'fell_through' ? (
          <View className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
            <Body className="font-semibold">This arrangement fell through</Body>
            <Caption className="text-ink-secondary">
              The accepted offer didn’t proceed to a lease. This is not a rejection of anyone’s terms.
              {thread.isHighValue
                ? ' Your GezaLink advisor will follow up on next steps.'
                : ' The listing is open again for new offers.'}
            </Caption>
          </View>
        ) : null}

        {/* Expiry notice (terminal) */}
        {thread.status === 'expired' ? (
          <View className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
            <Body className="font-semibold">This offer expired</Body>
            <Caption className="text-ink-secondary">
              It closed automatically after going without a response. No terms were rejected — you can
              start a new offer on the listing if it’s still available.
            </Caption>
          </View>
        ) : null}

        {/* Timeline */}
        <View className="gap-3">
          <Caption className="uppercase tracking-widest text-ink-muted">History</Caption>
          {thread.events.map((ev) => (
            <View key={ev.id} className="flex-row items-start gap-3">
              <View className="mt-1.5 h-2 w-2 rounded-full bg-brand-primary" />
              <View className="flex-1">
                <Body className="text-[14px]">{eventLine(ev, thread.viewerRole, thread.tenantName)}</Body>
                <Caption className="text-ink-muted">{formatRelativeTime(Date.parse(ev.createdAt))}</Caption>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Action bar */}
      {isMyTurn || canWithdraw ? (
        <StickyFormFooter minBottomPadding={32} className="border-t border-card-border bg-card-bg px-4 pt-3">
          {countering ? (
            <View className="gap-3">
              <InputField
                label="Counter amount (ETB)"
                keyboardType="number-pad"
                value={counterText ? formatAmount(counterText) : ''}
                onChangeText={(txt) => setCounterText(txt.replace(/[^0-9]/g, ''))}
                error={counterText.length > 0 && !counterValid ? 'This amount is too low.' : undefined}
              />
              <View className="flex-row gap-3">
                <Button
                  label="Cancel"
                  variant="secondary"
                  className="flex-1"
                  onPress={() => {
                    setCountering(false);
                    setCounterText('');
                  }}
                />
                <Button
                  label="Send counter"
                  className="flex-1"
                  loading={busy}
                  disabled={!counterValid}
                  onPress={() => void runAction(() => respondToOffer(thread.id, 'counter', counterText))}
                />
              </View>
            </View>
          ) : isMyTurn ? (
            <View className="gap-2.5">
              <View className="flex-row gap-3">
                <Button
                  label="Decline"
                  variant="danger"
                  className="flex-1"
                  onPress={() =>
                    confirm('Decline offer', 'This ends the negotiation.', () =>
                      void runAction(() => respondToOffer(thread.id, 'decline')),
                    )
                  }
                />
                <Button
                  label="Counter"
                  variant="secondary"
                  className="flex-1"
                  onPress={() => setCountering(true)}
                />
              </View>
              <Button
                label={`Accept ${formatAmount(thread.currentAmount)} ETB`}
                loading={busy}
                onPress={() =>
                  confirm('Accept offer', `Accept ${formatAmount(thread.currentAmount)} ETB?`, () =>
                    void runAction(() => respondToOffer(thread.id, 'accept')),
                  )
                }
              />
            </View>
          ) : canWithdraw ? (
            <Button
              label="Withdraw offer"
              variant="danger"
              leftIcon={<X size={17} color={colors.danger} strokeWidth={2} />}
              onPress={() =>
                confirm('Withdraw offer', 'Cancel your pending offer?', () =>
                  void runAction(() => withdrawOffer(thread.id)),
                )
              }
            />
          ) : null}
        </StickyFormFooter>
      ) : null}
    </SafeAreaView>
  );
}
