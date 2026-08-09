import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { CalendarDays, Check, PawPrint, Phone, Users } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate, formatEtb, formatTime, groupThousands } from '@/lib/format';
import { useThemeColors } from '@/providers/theme-provider';
import {
  fetchOfferContact,
  fetchOfferThread,
  reportFallThrough,
  respondToOffer,
} from '@/services/offers';
import type { OccupantType, OfferContact, OfferEvent, OfferStatus, OfferThread } from '@/types';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

// The broker prices counters as a real number here only to gate the button; the
// amount sent to the RPC stays the raw digit string and the server re-validates.
const MIN_OFFER_FRACTION = 0.5;

const OCCUPANT_LABELS: Record<OccupantType, string> = {
  family: 'Family',
  individual: 'Individual',
  students: 'Students',
  company: 'Company',
  other: 'Other',
};

function statusChip(status: OfferStatus, isMyTurn: boolean): { label: string; tone: Tone } {
  switch (status) {
    case 'awaiting_owner':
    case 'awaiting_tenant':
      return isMyTurn ? { label: 'Your turn', tone: 'warning' } : { label: 'Awaiting tenant', tone: 'neutral' };
    case 'accepted':
      return { label: 'Accepted', tone: 'success' };
    case 'declined':
      return { label: 'Declined', tone: 'neutral' };
    case 'withdrawn':
      return { label: 'Withdrawn', tone: 'neutral' };
    case 'auto_declined':
      return { label: 'Closed', tone: 'neutral' };
    case 'fell_through':
      return { label: 'Fell through', tone: 'neutral' };
    case 'expired':
      return { label: 'Expired', tone: 'neutral' };
  }
}

function eventLine(ev: OfferEvent, tenantName: string): string {
  // Broker viewer is always the 'owner' side.
  const who = ev.actorRole === 'owner' ? 'You' : tenantName;
  const amount = ev.amount != null ? formatEtb(ev.amount) : '';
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
      <Body>{label}</Body>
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
    const res = await fetchOfferThread(id);
    if (res.error) setNotFound(true);
    else setThread(res.data);
    setLoading(false);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Contact routing unlocks once accepted.
  useEffect(() => {
    if (thread?.status === 'accepted' && typeof id === 'string' && !contact) {
      fetchOfferContact(id).then((res) => {
        if (!res.error) setContact(res.data);
      });
    }
  }, [thread?.status, id, contact]);

  if (loading) return <LoadingScreen />;

  if (notFound || !thread) {
    return (
      <Screen edges="none">
        <Header title="Negotiation" />
        <View className="flex-1 items-center justify-center gap-4 p-8">
          <Body className="font-semibold">This offer is no longer available.</Body>
          <Button label="Go back" variant="secondary" onPress={() => router.back()} />
        </View>
      </Screen>
    );
  }

  const isMyTurn = thread.status === 'awaiting_owner' && thread.viewerRole === 'owner';
  const chip = statusChip(thread.status, isMyTurn);
  const minOffer = Math.round(Number(thread.listingPrice) * MIN_OFFER_FRACTION);
  const counterValid = Number(counterText) >= minOffer;

  const runAction = async (fn: () => Promise<{ error: string | null }>) => {
    if (busy) return;
    setBusy(true);
    const res = await fn();
    setBusy(false);
    if (res.error) {
      Alert.alert('Something went wrong', res.error);
      return;
    }
    setCountering(false);
    setCounterText('');
    setContact(null);
    setLoading(true);
    await load();
  };

  const confirm = (title: string, message: string, onYes: () => void) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Confirm', onPress: onYes },
    ]);

  return (
    <Screen edges="none">
      <Header title="Negotiation" />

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
              <Caption>Current offer</Caption>
              <Heading level="h2" className="text-brand-primary">
                {formatEtb(thread.currentAmount)}
              </Heading>
              <Caption>Asking {groupThousands(Number(thread.listingPrice))} ETB</Caption>
            </View>
            <Badge label={chip.label} tone={chip.tone} />
          </View>

          {/* Structured detail */}
          <View className="gap-2 border-t border-card-border pt-3">
            <SummaryRow icon={Users} label={`From ${thread.tenantName}`} />
            <SummaryRow
              icon={Users}
              label={`${thread.occupantCount} occupant${thread.occupantCount === 1 ? '' : 's'}${
                thread.occupantType ? ` · ${OCCUPANT_LABELS[thread.occupantType]}` : ''
              }`}
            />
            <SummaryRow
              icon={CalendarDays}
              label={`${
                thread.moveInEndDate
                  ? `Move-in ${formatDate(thread.moveInDate)} – ${formatDate(thread.moveInEndDate)}`
                  : `Move-in ${formatDate(thread.moveInDate)}`
              }${thread.leaseDurationMonths ? ` · ${thread.leaseDurationMonths}-month lease` : ''}`}
            />
            {thread.hasPets ? <SummaryRow icon={PawPrint} label="Has pets" /> : null}
          </View>
        </View>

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
                  You can now contact {contact.name} directly to arrange the viewing and lease.
                </Caption>
                <Button
                  label={`Call ${contact.name}`}
                  leftIcon={<Phone size={17} color={colors.white} strokeWidth={2} />}
                  onPress={() => Linking.openURL(`tel:${contact.phone}`).catch(() => {})}
                />
              </>
            ) : contact?.mode === 'call_center' ? (
              <Caption className="text-ink-secondary">
                This is a managed listing — the GezaLink call center
                {contact.advisorName?.trim() ? ` (${contact.advisorName.trim().split(/\s+/)[0]})` : ''} is
                coordinating the viewing with the tenant.
              </Caption>
            ) : (
              <ActivityIndicator color={colors.brand.primary} />
            )}

            {/* Fall-through — either party can report an accepted arrangement collapsed
                before the lease. Distinct from a decline; reopens the listing. */}
            <Pressable
              accessibilityRole="button"
              className="border-t border-brand-primary/20 pt-3"
              onPress={() =>
                confirm(
                  'Report fall-through',
                  "Let us know the arrangement fell through. The listing reopens for new offers. This isn't a rejection of anyone's terms.",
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
              The accepted offer didn&apos;t proceed to a lease. This is not a rejection of anyone&apos;s
              terms — the listing is open again for new offers.
            </Caption>
          </View>
        ) : null}

        {/* Expiry notice (terminal) */}
        {thread.status === 'expired' ? (
          <View className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
            <Body className="font-semibold">This offer expired</Body>
            <Caption className="text-ink-secondary">
              It closed automatically after going without a response. No terms were rejected.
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
                <Body>{eventLine(ev, thread.tenantName)}</Body>
                <Caption className="text-ink-muted">
                  {formatDate(ev.createdAt)} · {formatTime(ev.createdAt)}
                </Caption>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Action bar — only while it's the broker's turn to respond. */}
      {isMyTurn ? (
        <StickyFormFooter minBottomPadding={20} className="border-t border-card-border bg-card-bg px-4 pt-3">
          {countering ? (
            <View className="gap-3">
              <Input
                label="Counter amount (ETB)"
                keyboardType="number-pad"
                value={counterText ? groupThousands(Number(counterText)) : ''}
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
          ) : (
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
                label={`Accept ${formatEtb(thread.currentAmount)}`}
                loading={busy}
                onPress={() =>
                  confirm('Accept offer', `Accept ${formatEtb(thread.currentAmount)}?`, () =>
                    void runAction(() => respondToOffer(thread.id, 'accept')),
                  )
                }
              />
            </View>
          )}
        </StickyFormFooter>
      ) : null}
    </Screen>
  );
}
