import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { CheckCircle2, FileSignature, Ghost, Handshake, HelpCircle, MapPin, PlayCircle, RotateCcw, XCircle } from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { Alert, TextInput, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatTime } from '@/lib/format';
import { OUTCOME_LABEL } from '@/lib/labels';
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

    // Interested → the lead is now `negotiating` (Stage 8). Negotiation happens
    // manually off-platform; once terms are agreed the broker closes the deal.
    if (outcome === 'interested' && showing?.lead_id) {
      const leadId = showing.lead_id;
      return Alert.alert(
        'Tenant is interested',
        'Once you agree on the price and terms with both parties, close the deal to record it and start your commission.',
        [
          { text: 'Later', style: 'cancel', onPress: () => router.back() },
          { text: 'Close Deal', onPress: () => router.replace({ pathname: '/close-deal/[leadId]', params: { leadId } }) },
        ],
      );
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

  const done = showing.status === 'completed' || showing.status === 'cancelled';
  const inProgress = showing.status === 'in_progress';

  return (
    <Screen edges="none">
      <Header title="Showing" />
      <View className="flex-1 gap-4 p-5">
        <Card className="gap-1">
          <Caption className="font-semibold uppercase tracking-wider text-ink-muted">Property</Caption>
          <Heading level="h3">{showing.property_title ?? '—'}</Heading>
          {showing.lead_ref ? <Caption>Lead {showing.lead_ref}</Caption> : null}
          {showing.tenant_name ? <Caption>Tenant · {showing.tenant_name}</Caption> : null}
        </Card>

        {done ? (
          <Card className="items-center gap-2 py-8">
            <CheckCircle2 size={40} color={colors.slot.done} strokeWidth={2} />
            <Heading level="h3">Showing {showing.status === 'cancelled' ? 'Cancelled' : 'Completed'}</Heading>
            {showing.outcome ? <Caption>Outcome: {OUTCOME_LABEL[showing.outcome]}</Caption> : null}
            {showing.outcome === 'interested' && showing.listing_id ? (
              <Button
                label="Fill Agreement"
                variant="secondary"
                size="lg"
                className="mt-3 w-full"
                leftIcon={<FileSignature size={18} color={colors.brand.primary} strokeWidth={2} />}
                onPress={() =>
                  router.push({
                    pathname: '/agreement/[listingId]',
                    params: { listingId: showing.listing_id!, showingRequestId: showing.id, leadId: showing.lead_id ?? '' },
                  })
                }
              />
            ) : null}
            {showing.outcome === 'interested' && showing.lead_id ? (
              <Button
                label="Close Deal"
                size="lg"
                className="mt-3 w-full"
                leftIcon={<Handshake size={18} color={colors.white} strokeWidth={2} />}
                onPress={() => router.push({ pathname: '/close-deal/[leadId]', params: { leadId: showing.lead_id! } })}
              />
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
                      A reason is required. This is logged and the Call Center is notified to re-engage the tenant.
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
