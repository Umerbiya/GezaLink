import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, BadgeCheck, Check, Rocket } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatPrice } from '@/lib/format';
import { fetchBoostOptions, friendlyBoostError, requestBoost } from '@/services/supabase/boost-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { BoostBank, BoostPackage } from '@/types/listing-management';

export default function BoostScreen() {
  const colors = useThemeColors();
  const router = useRouter();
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

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">Boost Listing</Heading>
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
          <Body className="text-center font-semibold">Payment submitted</Body>
          <Caption className="text-center leading-[17px]">
            We&apos;ve recorded your transfer reference. Once an admin confirms the payment, your
            listing will be featured for {pkg?.label}. You can track the status under Boosts.
          </Caption>
          <Button label="Done" className="mt-1" onPress={() => router.replace('/owner')} />
        </View>
      ) : (
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: 40 }}
          >
            {params.title ? (
              <View className="flex-row items-center gap-2 rounded-field bg-brand-tint p-3">
                <Rocket size={18} color={colors.brand.primary} strokeWidth={2} />
                <Body className="flex-1 text-[13px] leading-[18px]" numberOfLines={2}>
                  Feature “{params.title}” at the top of search & the Featured section.
                </Body>
              </View>
            ) : null}

            {/* Package */}
            <View className="gap-2">
              <Body className="text-[14px] font-semibold">Choose a package</Body>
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
                      <Caption className="mt-0.5">Featured for {p.durationDays} days</Caption>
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
              <Body className="text-[14px] font-semibold">Transfer to a bank</Body>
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
                          <Caption>Account name</Caption>
                          <Caption className="font-semibold text-ink">{b.accountName}</Caption>
                        </View>
                        <View className="flex-row justify-between">
                          <Caption>Account number</Caption>
                          <Caption className="font-semibold text-ink">{b.accountNumber}</Caption>
                        </View>
                        <View className="flex-row justify-between">
                          <Caption>Amount to transfer</Caption>
                          <Caption className="font-bold text-brand-dark">
                            {pkg ? formatPrice(pkg.priceEtb, 'sale') : 'Select a package'}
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
              <Body className="text-[14px] font-semibold">Bank transfer reference</Body>
              <InputField
                label="Reference / transaction no."
                value={reference}
                onChangeText={setReference}
                autoCapitalize="characters"
              />
              <Caption>
                Transfer the exact amount, then paste the bank reference here. An admin verifies it
                before your boost goes live.
              </Caption>
            </View>

            {error ? <Caption className="text-danger">{error}</Caption> : null}

            <Button
              label="Submit payment"
              size="lg"
              leftIcon={<Rocket size={18} color={colors.white} strokeWidth={2.2} />}
              loading={submitting}
              disabled={!canSubmit || submitting}
              onPress={submit}
            />
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}
