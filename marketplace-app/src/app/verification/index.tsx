import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { CheckCircle2, CircleDashed, Clock, XCircle } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { listingErrorMessage } from '@/lib/listing-errors';
import { canSubmitKind, SUBMITTABLE_KINDS, type SubmittableKind } from '@/lib/verification';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { useFlag } from '@/providers/remote-config-provider';
import { fetchMyVerifications, type MyVerifications, type VerificationItem } from '@/services/api/verification-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** The words for why a document was turned down or removed, or the code itself when this build does not know it. */
function reasonLabel(code: string | null, t: (k: MessageKey, p?: Record<string, string | number>) => string): string | null {
  if (!code) return null;
  const key = `verify.reason.${code}` as MessageKey;
  const label = t(key);
  return label === key ? code : label;
}

function StatusIcon({ status }: { status: string }) {
  const colors = useThemeColors();
  if (status === 'approved') return <CheckCircle2 size={22} color={colors.brand.primary} strokeWidth={2} />;
  if (status === 'submitted') return <Clock size={22} color={colors.gold} strokeWidth={2} />;
  if (status === 'rejected' || status === 'revoked') return <XCircle size={22} color={colors.danger} strokeWidth={2} />;
  return <CircleDashed size={22} color={colors.ink.muted} strokeWidth={2} />;
}

function KindCard({
  kind,
  data,
  onSubmit,
}: {
  kind: SubmittableKind;
  data: MyVerifications;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  // The list is newest first, so the first row of a kind is where it stands now.
  const latest: VerificationItem | undefined = data.items.find((i) => i.kind === kind);
  const status = latest?.status ?? 'none';
  const applicable = canSubmitKind(kind, data.account_type);
  const reason = latest && (latest.status === 'rejected' || latest.status === 'revoked') ? reasonLabel(latest.reason_code, t) : null;
  const canAct = applicable && data.phone_verified && status !== 'submitted' && status !== 'approved';

  return (
    <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
      <View className="flex-row items-center gap-3">
        <StatusIcon status={status} />
        <View className="flex-1">
          <Body className="text-[15px] font-semibold">{t(`verify.kind.${kind}` as MessageKey)}</Body>
          <Caption>{t(`verify.badge.${kind}` as MessageKey)}</Caption>
        </View>
        <Caption className="font-semibold">{t(`verify.status.${status}` as MessageKey)}</Caption>
      </View>

      {latest?.status === 'approved' && latest.expires_on ? <Caption>{t('verify.expires', { date: latest.expires_on })}</Caption> : null}
      {reason ? <Caption className="text-danger">{t('verify.reason', { reason })}</Caption> : null}
      {latest?.note && (latest.status === 'rejected' || latest.status === 'revoked') ? <Caption>{latest.note}</Caption> : null}
      {!applicable ? <Caption>{t(kind === 'identity' ? 'verify.wrongAccountIdentity' : 'verify.wrongAccountLicence')}</Caption> : null}
      {applicable && !data.phone_verified ? <Caption>{t('verify.needPhone')}</Caption> : null}

      {canAct ? (
        <Button
          label={status === 'none' ? t('verify.submit') : t('verify.resubmit')}
          variant={status === 'none' ? 'primary' : 'secondary'}
          onPress={onSubmit}
        />
      ) : null}
    </View>
  );
}

/** The lister's verification hub (S3.4 service, S3.6 screen): the phone, then an ID for an individual or a trade licence for an agency. */
export default function VerificationScreen() {
  const verificationOn = useFlag('v2_verification');
  if (!verificationOn) return <Redirect href="/my-listings" />;
  return <VerificationHub />;
}

function VerificationHub() {
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const [data, setData] = useState<MyVerifications | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true);
      try {
        setData(await fetchMyVerifications());
        setError(undefined);
      } catch (err) {
        setError(listingErrorMessage(err, t));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [t],
  );

  // Back from the OTP screen or a submission: read it again.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('verify.title')} onBack={() => router.back()} />
      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: Math.max(insets.bottom, 20) + 24 }}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.brand.primary} />}
        >
          <Caption>{t('verify.intro')}</Caption>
          {error || !data ? <Caption className="text-danger">{error ?? t('verify.loadFailed')}</Caption> : null}
          {data ? (
            <>
              <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
                <View className="flex-row items-center gap-3">
                  <StatusIcon status={data.phone_verified ? 'approved' : 'none'} />
                  <View className="flex-1">
                    <Body className="text-[15px] font-semibold">{t('verify.phone')}</Body>
                    <Caption>{data.phone_verified ? t('verify.phoneVerified') : t('verify.phoneNot')}</Caption>
                  </View>
                </View>
                {!data.phone_verified ? <Button label={t('verify.phoneAction')} onPress={() => router.push('/verify-phone')} /> : null}
              </View>

              {SUBMITTABLE_KINDS.map((kind) => (
                <KindCard key={kind} kind={kind} data={data} onSubmit={() => router.push({ pathname: '/verification/[kind]', params: { kind } })} />
              ))}
            </>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
