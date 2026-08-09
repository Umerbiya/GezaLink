import { useLocalSearchParams, useRouter } from 'expo-router';
import { BadgeCheck, Check, Rocket } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Screen } from '@/components/ui/screen';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatEtb } from '@/lib/format';
import { useThemeColors } from '@/providers/theme-provider';
import { fetchBoostOptions, requestBrokerBoost } from '@/services/boost';
import type { BoostBank, BoostPackage } from '@/types';

export default function BoostScreen() {
  const router = useRouter();
  const colors = useThemeColors();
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
        if (active) setError(err instanceof Error ? err.message : 'Could not load boost options.');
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
    const res = await requestBrokerBoost(listingId, pkg.id, bank.id, reference);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setDone(true);
  };

  return (
    <Screen edges="none">
      <Header title="Boost Listing" />

      {loading ? (
        <LoadingScreen />
      ) : done ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <BadgeCheck size={28} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Body className="text-center font-semibold">Payment submitted</Body>
          <Caption className="text-center leading-[17px]">
            We&rsquo;ll activate the {pkg?.label ?? 'boost'} once your bank transfer is confirmed by an admin.
          </Caption>
          <Button label="Done" className="mt-1" onPress={() => router.back()} />
        </View>
      ) : (
        <>
          <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: 40 }}>
            {params.title ? (
              <View className="flex-row items-center gap-2 rounded-field bg-brand-tint p-3">
                <Rocket size={18} color={colors.brand.primary} strokeWidth={2} />
                <Body className="flex-1 text-[13px] leading-[18px]" numberOfLines={2}>
                  Feature &ldquo;{params.title}&rdquo; at the top of search results.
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
                      <Body className="font-bold text-brand-dark">{formatEtb(p.priceEtb)}</Body>
                      {active ? <Check size={18} color={colors.brand.primary} strokeWidth={2.4} /> : null}
                    </View>
                  </Pressable>
                );
              })}
              {packages.length === 0 ? <Caption>No boost packages are available right now.</Caption> : null}
            </View>

            {/* Bank */}
            <View className="gap-2">
              <Body className="text-[14px] font-semibold">Transfer to bank</Body>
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
                            {pkg ? formatEtb(pkg.priceEtb) : 'Select a package'}
                          </Caption>
                        </View>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
              {banks.length === 0 ? <Caption>No bank accounts are configured right now.</Caption> : null}
            </View>

            {/* Reference */}
            <View className="gap-2">
              <Input
                label="Bank transfer reference"
                value={reference}
                onChangeText={setReference}
                autoCapitalize="characters"
              />
              <Caption>Enter the reference/receipt number from your transfer.</Caption>
            </View>

            {error ? <Caption className="text-danger">{error}</Caption> : null}
          </FormScrollView>

          <StickyFormFooter className="border-t border-card-border bg-card-bg px-4 pt-4">
            <Button
              label="Submit Payment"
              size="lg"
              leftIcon={<Rocket size={18} color={colors.white} strokeWidth={2.2} />}
              loading={submitting}
              disabled={!canSubmit || submitting}
              onPress={submit}
            />
          </StickyFormFooter>
        </>
      )}
    </Screen>
  );
}
