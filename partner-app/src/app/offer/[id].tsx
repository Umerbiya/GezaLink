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
import { ErrorState, LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate, formatEtb, formatTime, groupThousands } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { parseMoneyCents } from '@/lib/money';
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

// Total `counter` rounds allowed per thread — mirrors respond_offer's server cap
// (counter_limit_reached). Beyond this only accept/decline remain.
const COUNTER_CAP = 10;

/** Terminal, non-accepted closures that warrant an inline "why actions are gone" notice. */
function closedNotice(status: OfferStatus): string | null {
  switch (status) {
    case 'declined':
      return 'This offer was declined — the negotiation is closed.';
    case 'withdrawn':
      return 'The tenant withdrew this offer.';
    case 'auto_declined':
      return 'This offer closed automatically — another offer on the listing was accepted.';
    default:
      return null;
  }
}

const OCCUPANT_LABELS: Record<OccupantType, string> = {
  family: 'Family',
  individual: 'Individual',
  students: 'Students',
  company: 'Company',
  other: 'Other',
};

/** A backup-queued offer is still `accepted` server-side, but a different tenant
 *  signed first and holds the listing's Tier-2 reserve — it must never read as a
 *  live green "Accepted" (audit B3/A10). */
function statusChip(
  status: OfferStatus,
  isMyTurn: boolean,
  backupQueuedAt: string | null,
): { label: string; tone: Tone } {
  if (status === 'accepted' && backupQueuedAt) return { label: 'Backup offer', tone: 'info' };
  switch (status) {
    case 'awaiting_owner':
    case 'awaiting_tenant':
      return isMyTurn ? { label: 'Your turn', tone: 'warning' } : { label: 'Awaiting tenant', tone: 'neutral' };
    case 'ghost':
      return { label: 'Following up', tone: 'warning' };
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [countering, setCountering] = useState(false);
  const [counterText, setCounterText] = useState('');
  const [contact, setContact] = useState<OfferContact | null>(null);

  const load = useCallback(async () => {
    if (typeof id !== 'string') return;
    const res = await fetchOfferThread(id);
    if (res.error !== null) setLoadError(res.error);
    else {
      setThread(res.data);
      setLoadError(null);
    }
    setLoading(false);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Live updates: subscribe to this offer's row + its event inserts and refetch the
  // thread through the RPC on any change (signal-then-refetch — the SECURITY DEFINER
  // get_offer_thread stays the source of truth; realtime is only a "something changed"
  // ping). Best-effort: if the socket never connects, useFocusEffect still refreshes.
  useEffect(() => {
    if (typeof id !== 'string') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 400);
    };
    const channel = supabase
      .channel(`offer:${id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'offer_events', filter: `offer_id=eq.${id}` },
        bump,
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'offers', filter: `id=eq.${id}` },
        bump,
      )
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [id, load]);

  // Contact routing unlocks once accepted.
  useEffect(() => {
    if (thread?.status === 'accepted' && typeof id === 'string' && !contact) {
      fetchOfferContact(id).then((res) => {
        if (res.error === null) setContact(res.data);
      });
    }
  }, [thread?.status, id, contact]);

  if (loading) return <LoadingScreen />;

  // No thread yet + an error → offer is gone or unreachable. The Header back arrow
  // covers "go back"; ErrorState offers a retry for the transient/network case.
  if (!thread) {
    return (
      <Screen edges="none">
        <Header title="Negotiation" />
        <ErrorState
          message={loadError ?? 'This offer is no longer available.'}
          onRetry={() => {
            setLoadError(null);
            setLoading(true);
            void load();
          }}
        />
      </Screen>
    );
  }

  // §4 ghost ladder (A1): at T+48h the SLA cron freezes the awaiting direction and
  // flips the offer to `ghost`. It is NOT terminal — respond_offer accepts `ghost`
  // and derives the awaited party from last_actor_role, so the broker can still
  // answer and their response clears the ghost flag. Keeping the action bar hidden
  // here is what locked them out of their own negotiation.
  // `ghost` froze the awaiting direction, but last_actor_role encodes it losslessly:
  // the waiting party is the last actor, so the AWAITED party is the opposite. The
  // broker (always the 'owner' side) is awaited iff the tenant acted last — the same
  // derivation respond_offer does server-side, so the bar never shows when the RPC
  // would answer `not_your_turn`.
  const isGhost = thread.status === 'ghost';
  const isMyTurn =
    thread.viewerRole === 'owner' &&
    (thread.status === 'awaiting_owner' || (isGhost && thread.lastActorRole === 'tenant'));
  const isBackup = thread.status === 'accepted' && !!thread.backupQueuedAt;
  const chip = statusChip(thread.status, isMyTurn, thread.backupQueuedAt);
  // Integer cents throughout — the 50% floor is derived from the asking price
  // without ever putting an ETB figure through a double (audit B1).
  const minOfferCents = Math.round((parseMoneyCents(thread.listingPrice) ?? 0) * MIN_OFFER_FRACTION);
  const counterValid = (parseMoneyCents(counterText) ?? -1) >= minOfferCents;
  const counterRounds = thread.events.filter((e) => e.type === 'counter').length;
  const atCounterCap = counterRounds >= COUNTER_CAP;
  const notice = closedNotice(thread.status);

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
              <Caption>Asking {groupThousands(thread.listingPrice)} ETB</Caption>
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
              <Body className="font-semibold text-brand-dark">
                {isBackup ? 'Offer accepted — backup' : 'Offer accepted'}
              </Body>
            </View>
            {isBackup ? (
              <Caption className="text-ink-secondary">
                Another tenant signed the agreement first and currently holds this listing. This
                offer stays live as a backup and reactivates automatically if that reservation
                lapses.
              </Caption>
            ) : null}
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
              accessibilityLabel="Report that the arrangement fell through"
              testID="offer-fall-through"
              className="border-t border-brand-primary/20 pt-3"
              onPress={() =>
                confirm(
                  'Report fall-through',
                  isBackup
                    ? "Let us know this backup arrangement fell through. It closes this offer only — the listing stays reserved for the tenant who signed first. This isn't a rejection of anyone's terms."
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

        {/* Closed notice (declined / withdrawn / auto-declined) — explains why the
            action bar is gone after a live/realtime refetch flips the status. */}
        {notice ? (
          <View className="gap-1 rounded-card border border-card-border bg-card-bg p-4">
            <Caption className="text-ink-secondary">{notice}</Caption>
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
          {/* Explains why the chip reads "Following up" while the bar is live. */}
          {isGhost ? (
            <Caption className="pb-2.5 text-center text-warning">
              This offer went quiet — your response reopens it.
            </Caption>
          ) : null}
          {countering ? (
            <View className="gap-3">
              <Input
                label="Counter amount (ETB)"
                accessibilityLabel="Counter amount in birr"
                testID="offer-counter-input"
                keyboardType="number-pad"
                value={counterText ? groupThousands(counterText) : ''}
                onChangeText={(txt) => setCounterText(txt.replace(/[^0-9]/g, ''))}
                error={counterText.length > 0 && !counterValid ? 'This amount is too low.' : undefined}
                hint={`Counter round ${Math.min(counterRounds + 1, COUNTER_CAP)} of ${COUNTER_CAP}`}
              />
              <View className="flex-row gap-3">
                <Button
                  label="Cancel"
                  variant="secondary"
                  className="flex-1"
                  testID="offer-counter-cancel"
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
                  testID="offer-counter-send"
                  onPress={() => void runAction(() => respondToOffer(thread.id, 'counter', counterText))}
                />
              </View>
            </View>
          ) : (
            <View className="gap-2.5">
              {atCounterCap ? (
                <Caption className="text-center text-ink-secondary">
                  Counter limit reached — accept or decline to continue.
                </Caption>
              ) : null}
              <View className="flex-row gap-3">
                <Button
                  label="Decline"
                  variant="danger"
                  className="flex-1"
                  testID="offer-decline"
                  accessibilityHint="Ends the negotiation"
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
                  disabled={atCounterCap}
                  testID="offer-counter"
                  accessibilityHint="Propose a different amount to the tenant"
                  onPress={() => setCountering(true)}
                />
              </View>
              <Button
                label={`Accept ${formatEtb(thread.currentAmount)}`}
                loading={busy}
                testID="offer-accept"
                accessibilityHint="Accepts the tenant's current offer amount"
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
