import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { CheckCircle2, FileSignature, Ghost, Handshake, HelpCircle, MapPin, Phone, PlayCircle, RotateCcw, XCircle } from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { Alert, Linking, TextInput, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate, formatTime } from '@/lib/format';
import { OUTCOME_LABEL } from '@/lib/labels';
import { isShowingFinished, ledToAgreement, showingStateLabel, toShowingState } from '@/lib/showing-state';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { completeShowing, getShowing, startShowing, verifyShowingCode, type ShowingDetail } from '@/services/showings';
import type { ShowingOutcome } from '@/types';

const OUTCOMES: { value: ShowingOutcome; icon: React.ComponentType<any>; desc: string }[] = [
  { value: 'interested', icon: CheckCircle2, desc: 'Tenant wants to proceed' },
  { value: 'not_interested', icon: XCircle, desc: 'Tenant does not want the unit' },
  { value: 'needs_follow_up', icon: HelpCircle, desc: 'Tenant is undecided' },
  { value: 'owner_cancelled', icon: RotateCcw, desc: 'Owner unavailable or withdrew' },
  { value: 'tenant_did_not_attend', icon: Ghost, desc: 'No-show (code never verified)' },
];

export default function ShowingExecution() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const { broker } = useAuth();
  const [showing, setShowing] = useState<ShowingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [choosingOutcome, setChoosingOutcome] = useState(false);
  const [noShowMode, setNoShowMode] = useState(false);
  const [noShowReason, setNoShowReason] = useState('');

  const load = useCallback(async () => {
    const res = await getShowing(id);
    setShowing(res.data ?? null);
    setLoading(false);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onStart = async () => {
    setBusy(true);
    const res = await startShowing(id);
    setBusy(false);
    if (res.error) return Alert.alert('Could not start', res.error);
    void load();
  };

  /** Re-sends the SMS/push/in-app code to the tenant without re-opening the showing. */
  const onResend = async () => {
    setBusy(true);
    const res = await startShowing(id);
    setBusy(false);
    if (res.error) return Alert.alert('Could not resend', res.error);
    Alert.alert('Code resent', 'The tenant has been notified again (SMS, push, and in-app).');
  };

  const onVerify = async () => {
    setError(undefined);
    setBusy(true);
    const res = await verifyShowingCode(id, code);
    setBusy(false);
    if (res.error) return setError(res.error);
    setCode('');
    void load();
  };

  const onComplete = async (outcome: ShowingOutcome, note?: string) => {
    setBusy(true);
    const res = await completeShowing(id, outcome, note);
    setBusy(false);
    if (res.error) return Alert.alert('Could not complete', res.error);

    // Interested: the agreement and the deal both start from an ACCEPTED OFFER (D10), not from the
    // showing. Re-read the showing so an offer accepted while it ran is picked up.
    if (outcome === 'interested') {
      const fresh = await getShowing(id);
      const offerId = fresh.data?.accepted_offer_id ?? null;
      if (fresh.data) setShowing(fresh.data);
      if (offerId) {
        return Alert.alert(
          'Tenant is interested',
          'An offer is already accepted. Fill the agreement on-site, then the listing’s Premium Broker closes the deal with the same code.',
          [
            { text: 'Later', style: 'cancel', onPress: () => router.back() },
            {
              text: 'Fill Agreement',
              onPress: () =>
                router.replace({ pathname: '/agreement/[offerId]', params: { offerId, showingRequestId: id } }),
            },
          ],
        );
      }
      Alert.alert(
        'Tenant is interested',
        'The agreement and the deal start from an accepted offer. Once the tenant’s offer is accepted, open it to continue.',
      );
      return router.back();
    }

    Alert.alert('Showing completed', `Outcome: ${OUTCOME_LABEL[outcome]}`);
    router.back();
  };

  if (loading) return <LoadingScreen />;
  if (!showing) {
    return (
      <Screen edges="none">
        <Header title="Showing" />
        <View className="flex-1 items-center justify-center">
          <Body className="font-semibold">Showing not found</Body>
        </View>
      </Screen>
    );
  }

  const state = toShowingState(showing.status_v2, showing.status);
  const done = isShowingFinished(state);
  const inProgress = state === 'in_progress';
  const outcome = showing.outcome_v2 ?? showing.outcome;
  const offerId = showing.accepted_offer_id;

  return (
    <Screen edges="none">
      <Header title="Showing" />
      <View className="flex-1 gap-4 p-5">
        <Card className="gap-1">
          <Caption className="font-semibold uppercase tracking-wider text-ink-muted">Property</Caption>
          <Heading level="h3">{showing.property_title ?? '—'}</Heading>
          {showing.tenant_name ? <Caption>Tenant · {showing.tenant_name}</Caption> : null}
          {showing.requirement ? (
            <Caption>
              {showing.requirement.occupants ? `${showing.requirement.occupants} occupant${showing.requirement.occupants === 1 ? '' : 's'}` : null}
              {showing.requirement.occupants && showing.requirement.move_in_from ? ' · ' : null}
              {showing.requirement.move_in_from ? `Move-in ${formatDate(showing.requirement.move_in_from)}` : null}
            </Caption>
          ) : null}
          {/* The phone is released only after the tenant's code is verified (anti-leakage). */}
          {showing.tenant_phone ? (
            <Button
              label={`Call ${showing.tenant_name ?? 'tenant'}`}
              variant="secondary"
              size="sm"
              className="mt-2"
              leftIcon={<Phone size={16} color={colors.brand.dark} strokeWidth={2} />}
              onPress={() => Linking.openURL(`tel:${showing.tenant_phone}`).catch(() => {})}
            />
          ) : null}
        </Card>

        {/* The customer's GezaLink advisor — for coordination. Absent when you ARE the advisor. */}
        {showing.advisor?.name ? (
          <Card className="flex-row items-center justify-between gap-3">
            <View className="flex-1">
              <Caption className="font-semibold uppercase tracking-wider text-ink-muted">Customer&apos;s advisor</Caption>
              <Body className="font-semibold" numberOfLines={1}>
                {showing.advisor.name}
              </Body>
            </View>
            {showing.advisor.phone ? (
              <Button
                label="Call"
                variant="secondary"
                size="sm"
                leftIcon={<Phone size={16} color={colors.brand.dark} strokeWidth={2} />}
                onPress={() => Linking.openURL(`tel:${showing.advisor?.phone}`).catch(() => {})}
              />
            ) : null}
          </Card>
        ) : null}

        {done ? (
          <Card className="items-center gap-2 py-8">
            <CheckCircle2 size={40} color={colors.slot.done} strokeWidth={2} />
            <Heading level="h3">{state === 'no_show' ? 'Recorded as a no-show' : `Showing ${showingStateLabel(state)}`}</Heading>
            {outcome ? <Caption>Outcome: {OUTCOME_LABEL[outcome] ?? outcome}</Caption> : null}
            {ledToAgreement(state, outcome) && offerId ? (
              <Button
                label="Fill Agreement"
                variant="secondary"
                size="lg"
                className="mt-3 w-full"
                leftIcon={<FileSignature size={18} color={colors.brand.primary} strokeWidth={2} />}
                onPress={() =>
                  router.push({ pathname: '/agreement/[offerId]', params: { offerId, showingRequestId: showing.id } })
                }
              />
            ) : null}
            {ledToAgreement(state, outcome) && offerId && broker?.tier === 'premium' ? (
              <Button
                label="Close Deal"
                size="lg"
                className="mt-3 w-full"
                leftIcon={<Handshake size={18} color={colors.white} strokeWidth={2} />}
                onPress={() => router.push({ pathname: '/close-deal/[offerId]', params: { offerId } })}
              />
            ) : null}
            {ledToAgreement(state, outcome) && !offerId ? (
              <Caption className="px-4 text-center text-ink-muted">
                The agreement and the deal start from an accepted offer. Once the tenant&apos;s offer is accepted,
                open it from the Offers tab.
              </Caption>
            ) : null}
          </Card>
        ) : !inProgress ? (
          // Idle → Start Showing
          <Card className="items-center gap-4 py-8">
            <Body muted className="text-center">
              Tap Start Showing when you arrive at the property. Your location and start time are recorded.
            </Body>
            <Button label="Start Showing" size="lg" loading={busy} leftIcon={<PlayCircle size={18} color={colors.white} strokeWidth={2} />} onPress={onStart} />
          </Card>
        ) : choosingOutcome ? (
          // Outcome selection
          <Card className="gap-2">
            <Heading level="h3" className="pb-1">
              Select Outcome
            </Heading>
            {OUTCOMES.map((o) => {
              const Icon = o.icon;
              return (
                <Button
                  key={o.value}
                  label={OUTCOME_LABEL[o.value]}
                  variant="secondary"
                  loading={busy}
                  leftIcon={<Icon size={18} color={colors.brand.dark} strokeWidth={2} />}
                  onPress={() => onComplete(o.value)}
                />
              );
            })}
          </Card>
        ) : (
          // In progress → verify code, then complete
          <>
            <Card className="gap-2">
              <View className="flex-row items-center gap-2">
                <View className="h-2.5 w-2.5 rounded-full bg-danger" />
                <Heading level="h3" className="text-danger">
                  Showing in Progress
                </Heading>
              </View>
              <Row label="Started" value={showing.started_at ? formatTime(showing.started_at) : '—'} />
              <View className="flex-row items-center gap-1.5">
                <MapPin size={14} color={colors.success} strokeWidth={2} />
                <Caption className="text-success">Location confirmed</Caption>
              </View>
            </Card>

            {showing.code_verified ? (
              <Card className="items-center gap-3 py-6">
                <CheckCircle2 size={36} color={colors.success} strokeWidth={2} />
                <Heading level="h3" className="text-success">
                  Showing Verified
                </Heading>
                <Caption className="text-center">Tenant attendance recorded. Proceed with the showing.</Caption>
                <Button label="Complete Showing" size="lg" className="mt-1 w-full" onPress={() => setChoosingOutcome(true)} />
              </Card>
            ) : (
              <Card className="gap-3">
                <Caption className="font-semibold text-ink-secondary">Enter Showing Code</Caption>
                <Body muted className="text-[13px]">
                  Ask the tenant for the 6-digit code they received by SMS / Notification.
                </Body>
                <TextInput
                  value={code}
                  onChangeText={(v) => setCode(v.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="______"
                  placeholderTextColor={colors.ink.muted}
                  className="rounded-field border border-card-border bg-neutral-bg py-3 text-center text-[24px] font-bold tracking-[8px] text-ink"
                  editable={!noShowMode}
                />
                {error ? <Caption className="text-danger">{error}</Caption> : null}
                {!noShowMode ? (
                  <>
                    <Button label="Verify Code" size="lg" loading={busy} disabled={code.length !== 6} onPress={onVerify} />
                    <Button label="Resend code to tenant" variant="ghost" loading={busy} onPress={onResend} />
                    <Button label="Tenant did not attend" variant="ghost" onPress={() => setNoShowMode(true)} />
                  </>
                ) : (
                  <View className="gap-3 rounded-field border border-danger/30 bg-danger-bg p-3">
                    <Caption className="font-semibold text-danger">Record a no-show</Caption>
                    <Body muted className="text-[13px]">
                      A reason is required. This is logged and the tenant’s advisor is notified to follow up with them.
                    </Body>
                    <TextInput
                      value={noShowReason}
                      onChangeText={setNoShowReason}
                      placeholder="e.g. Tenant did not arrive within 20 minutes"
                      placeholderTextColor={colors.ink.muted}
                      multiline
                      className="min-h-[64px] rounded-field border border-card-border bg-neutral-bg p-3 text-[14px] text-ink"
                    />
                    <Button
                      label="Confirm no-show"
                      variant="danger"
                      loading={busy}
                      disabled={!noShowReason.trim()}
                      onPress={() => onComplete('tenant_did_not_attend', noShowReason.trim())}
                    />
                    <Button label="Cancel" variant="ghost" onPress={() => { setNoShowMode(false); setNoShowReason(''); }} />
                  </View>
                )}
              </Card>
            )}
          </>
        )}
      </View>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      <Caption className="font-semibold text-ink">{value}</Caption>
    </View>
  );
}
