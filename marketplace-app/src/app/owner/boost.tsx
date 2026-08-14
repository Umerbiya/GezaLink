import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, BadgeCheck, Check, Rocket } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useBrokerOwnerGuard } from '@/hooks/use-broker-owner-guard';
import { cn } from '@/lib/cn';
import { formatPrice } from '@/lib/format';
import { useTranslation } from '@/providers/locale-provider';
import { fetchBoostOptions, friendlyBoostError, requestBoost } from '@/services/supabase/boost-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { BoostBank, BoostPackage } from '@/types/listing-management';

export default function BoostScreen() {
  const redirectingBroker = useBrokerOwnerGuard();
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ listingId: string; title?: string }>();
  const listingId = typeof params.listingId === 'string' ? params.listingId : '';

  const [loading, setLoading] = useState(true);
  const [packages, setPackages] = useState<BoostPackage[]>([]);
  const [banks, setBanks] = useState<BoostBank[]>([]);
  const [packageId, setPackageId] = useState<string | undefined>();
  const [bankId, setBankId] = useState<string | undefined>();
  const [reference, setReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const opts = await fetchBoostOptions();
        if (!active) return;
        setPackages(opts.packages);
        setBanks(opts.banks);
      } catch (err) {
        if (active) setError(friendlyBoostError(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const pkg = packages.find((p) => p.id === packageId);
  const bank = banks.find((b) => b.id === bankId);
  const canSubmit = !!pkg && !!bank && reference.trim().length >= 3 && !!listingId;

  const submit = async () => {
    if (!canSubmit || !pkg || !bank) return;
    setError(undefined);
    setSubmitting(true);
    try {
      await requestBoost(listingId, pkg.id, bank.id, reference);
      setSubmitting(false);
      setDone(true);
    } catch (err) {
      setSubmitting(false);
      setError(friendlyBoostError(err));
    }
  };

  // Broker sessions are redirected away by the guard above; render nothing meanwhile.
  if (redirectingBroker) return null;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">{t('boost.title')}</Heading>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : done ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <BadgeCheck size={28} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Body className="text-center font-semibold">{t('boost.paymentSubmitted')}</Body>
          <Caption className="text-center leading-[17px]">
            {t('boost.paymentSubmittedBody', { label: pkg?.label ?? '' })}
          </Caption>
          <Button label={t('common.done')} className="mt-1" onPress={() => router.replace('/owner')} />
        </View>
      ) : (
        <FormScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: 40 }}
        >
            {params.title ? (
              <View className="flex-row items-center gap-2 rounded-field bg-brand-tint p-3">
                <Rocket size={18} color={colors.brand.primary} strokeWidth={2} />
                <Body className="flex-1 text-[13px] leading-[18px]" numberOfLines={2}>
                  {t('boost.featureBanner', { title: params.title })}
                </Body>
              </View>
            ) : null}

            {/* Package */}
            <View className="gap-2">
              <Body className="text-[14px] font-semibold">{t('boost.choosePackage')}</Body>
              {packages.map((p) => {
                const active = packageId === p.id;
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setPackageId(p.id)}
                    className={cn(
                      'flex-row items-center justify-between rounded-card border p-4',
                      active ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg',
                    )}
                  >
                    <View>
                      <Body className="font-semibold">{p.label}</Body>
                      <Caption className="mt-0.5">
                        {t('boost.featuredForDays', { days: p.durationDays })}
                      </Caption>
                    </View>
                    <View className="flex-row items-center gap-2">
                      <Body className="font-bold text-brand-dark">{formatPrice(p.priceEtb, 'sale')}</Body>
                      {active ? <Check size={18} color={colors.brand.primary} strokeWidth={2.4} /> : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {/* Bank */}
            <View className="gap-2">
              <Body className="text-[14px] font-semibold">{t('boost.transferToBank')}</Body>
              {banks.map((b) => {
                const active = bankId === b.id;
                return (
                  <Pressable
                    key={b.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setBankId(b.id)}
                    className={cn(
                      'rounded-card border p-4',
                      active ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg',
                    )}
                  >
                    <View className="flex-row items-center justify-between">
                      <Body className="font-semibold">{b.bankName}</Body>
                      {active ? <Check size={18} color={colors.brand.primary} strokeWidth={2.4} /> : null}
                    </View>
                    {active ? (
                      <View className="mt-2 gap-1 border-t border-card-border pt-2">
                        <View className="flex-row justify-between">
                          <Caption>{t('boost.accountName')}</Caption>
                          <Caption className="font-semibold text-ink">{b.accountName}</Caption>
                        </View>
                        <View className="flex-row justify-between">
                          <Caption>{t('boost.accountNumber')}</Caption>
                          <Caption className="font-semibold text-ink">{b.accountNumber}</Caption>
                        </View>
                        <View className="flex-row justify-between">
                          <Caption>{t('boost.amountToTransfer')}</Caption>
                          <Caption className="font-bold text-brand-dark">
                            {pkg ? formatPrice(pkg.priceEtb, 'sale') : t('boost.selectPackage')}
                          </Caption>
                        </View>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>

            {/* Reference */}
            <View className="gap-2">
              <Body className="text-[14px] font-semibold">{t('boost.bankReference')}</Body>
              <InputField
                label={t('boost.referenceLabel')}
                value={reference}
                onChangeText={setReference}
                autoCapitalize="characters"
              />
              <Caption>{t('boost.referenceHint')}</Caption>
            </View>

            {error ? <Caption className="text-danger">{error}</Caption> : null}

            <Button
              label={t('boost.submitPayment')}
              size="lg"
              leftIcon={<Rocket size={18} color={colors.white} strokeWidth={2.2} />}
              loading={submitting}
              disabled={!canSubmit || submitting}
              onPress={submit}
            />
        </FormScrollView>
      )}
    </SafeAreaView>
  );
}
