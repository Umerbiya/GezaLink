import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PostingFeeSection, type PlanChoice } from '@/components/lister/posting-fee';
import { Button } from '@/components/ui/button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { errorCode, listingErrorMessage } from '@/lib/listing-errors';
import { useTranslation } from '@/providers/locale-provider';
import { renewListing } from '@/services/api/my-listings-repo';

/**
 * Renewing an expired listing (S4.4). A renewal takes a NEW slot, so the lister is told what it uses or costs before it happens:
 * stock or the free window renews on the spot; with billing on and nothing in stock they pick a duration and go on to the payment
 * screen, where the listing waits (`pending_payment`) until Finance confirms the payment.
 */
export default function RenewListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const [choice, setChoice] = useState<PlanChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const onChange = useCallback((c: PlanChoice | null) => setChoice(c), []);
  const paying = choice?.plan.mode === 'payment';

  const renew = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await renewListing(id, paying ? choice?.duration : null);
      if (result.order) {
        router.replace({ pathname: '/orders/[id]', params: { id: result.order.id } });
        return;
      }
      Alert.alert(result.status === 'active' ? t('lister.wentLive') : t('lister.submittedForReview'));
      router.replace({ pathname: '/my-listings/[id]', params: { id } });
    } catch (err) {
      if (errorCode(err) === 'phone_not_verified') {
        Alert.alert(t('lister.gate.phoneTitle'), t('lister.gate.phoneBody'), [
          { text: t('lister.cancel'), style: 'cancel' },
          { text: t('lister.gate.verifyPhone'), onPress: () => router.push('/verify-phone') },
        ]);
      } else {
        setProblem(listingErrorMessage(err, t));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('posting.renewTitle')} onBack={() => router.back()} />
      <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 32 }}>
        <Body>{t('lister.confirmRenew')}</Body>
        <PostingFeeSection listingId={id} onChange={onChange} />
        {problem ? (
          <View className="rounded-field border border-danger bg-danger-bg px-4 py-3">
            <Caption className="text-danger">{problem}</Caption>
          </View>
        ) : null}
        <Button
          label={busy ? t('posting.renewing') : paying ? t('posting.continue') : t('posting.renewConfirm')}
          onPress={() => void renew()}
          disabled={busy || !choice || choice.plan.mode === 'awaiting_payment' || (paying && choice.duration == null)}
        />
      </FormScrollView>
    </SafeAreaView>
  );
}
