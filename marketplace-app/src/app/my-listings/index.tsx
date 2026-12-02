import { useFocusEffect, useRouter } from 'expo-router';
import { Home, Plus, ShieldCheck } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ListingCard } from '@/components/lister/listing-card';
import { AnimatedItem } from '@/components/ui/animated-item';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterTabBar } from '@/components/ui/filter-tab-bar';
import { IconButton } from '@/components/ui/icon-button';
import { ListScreenHeader } from '@/components/ui/list-screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { useListingActions } from '@/hooks/use-listing-actions';
import { listingErrorMessage } from '@/lib/listing-errors';
import { matchesFilter, STATUS_FILTERS, type StatusFilter } from '@/lib/listing-status';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { useFlag } from '@/providers/remote-config-provider';
import { fetchMyListings, type MyListingRow } from '@/services/api/my-listings-repo';
import { fetchMyVerifications, type MyVerifications } from '@/services/api/verification-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** Up to five pages of 100: a lister with more than that has bigger problems than this screen. */
async function loadAll(): Promise<MyListingRow[]> {
  const rows: MyListingRow[] = [];
  for (let page = 0; page < 5; page++) {
    const { items, has_more } = await fetchMyListings({ limit: 100, offset: page * 100 });
    rows.push(...items);
    if (!has_more) break;
  }
  return rows;
}

/** What the lister still has to do before the platform treats them as a trusted source: the phone, then an ID or a licence. */
function nextVerificationStep(v: MyVerifications | null): 'phone' | 'document' | null {
  if (!v) return null;
  if (!v.phone_verified) return 'phone';
  const kind = v.account_type === 'agency' ? 'business_license' : 'identity';
  const held = v.items.some((i) => i.kind === kind && (i.status === 'approved' || i.status === 'submitted'));
  return held ? null : 'document';
}

export default function MyListingsScreen() {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const verificationOn = useFlag('v2_verification');
  const [rows, setRows] = useState<MyListingRow[]>([]);
  const [verification, setVerification] = useState<MyVerifications | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [filter, setFilter] = useState<StatusFilter>('all');

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (mode === 'refresh') setRefreshing(true);
      try {
        const [list, v] = await Promise.all([loadAll(), fetchMyVerifications().catch(() => null)]);
        setRows(list);
        setVerification(v);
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

  // Back from the wizard, the OTP screen or a verification screen: read it all again.
  useFocusEffect(
    useCallback(() => {
      void load('initial');
    }, [load]),
  );

  const { act } = useListingActions(() => void load('refresh'));

  const counts = useMemo(() => {
    const out = {} as Record<StatusFilter, number>;
    for (const f of STATUS_FILTERS) out[f] = rows.filter((r) => matchesFilter(f, r.status)).length;
    return out;
  }, [rows]);
  const visible = useMemo(() => rows.filter((r) => matchesFilter(filter, r.status)), [rows, filter]);
  const step = nextVerificationStep(verification);
  // The phone gate is always on; asking for an ID or a licence waits for the moderators' queue (`v2_verification`).
  const prompt = step === 'document' && !verificationOn ? null : step;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="bg-card-bg">
        <ListScreenHeader
          title={t('lister.title')}
          onBack={() => router.back()}
          rightActions={
            <>
              {verificationOn ? (
                <IconButton
                  accessibilityLabel={t('account.verification')}
                  onPress={() => router.push('/verification')}
                  icon={<ShieldCheck size={22} color={colors.ink.secondary} strokeWidth={2.2} />}
                />
              ) : null}
              <IconButton
                accessibilityLabel={t('lister.newListingA11y')}
                onPress={() => router.push('/my-listings/new')}
                className="bg-brand-tint"
                icon={<Plus size={22} color={colors.brand.primary} strokeWidth={2.4} />}
              />
            </>
          }
        />
        {!loading && rows.length > 0 ? (
          <FilterTabBar
            items={STATUS_FILTERS.map((f) => ({ key: f, label: t(`lister.filter.${f}` as MessageKey), count: counts[f] }))}
            activeKey={filter}
            onChange={setFilter}
          />
        ) : null}
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 12, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={colors.brand.primary} />}
        >
          {error ? <Caption className="text-danger">{error}</Caption> : null}

          {prompt === 'phone' ? (
            <View className="gap-2 rounded-card border border-gold bg-gold-bg p-4">
              <Body className="font-semibold">{t('lister.gate.phoneTitle')}</Body>
              <Caption>{t('lister.gate.phoneBody')}</Caption>
              <Button label={t('lister.gate.verifyPhone')} onPress={() => router.push('/verify-phone')} />
            </View>
          ) : null}
          {prompt === 'document' ? (
            <View className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
              <Body className="font-semibold">{t('lister.gate.verifyTitle')}</Body>
              <Caption>{verification?.account_type === 'agency' ? t('lister.gate.verifyBodyAgency') : t('lister.gate.verifyBodyOwner')}</Caption>
              <Button label={t('lister.gate.verifyNow')} variant="secondary" onPress={() => router.push('/verification')} />
            </View>
          ) : null}

          {rows.length === 0 ? (
            <EmptyState
              icon={Home}
              title={t('lister.empty')}
              description={t('lister.emptyBody')}
              action={{
                label: t('lister.createListing'),
                onPress: () => router.push('/my-listings/new'),
                leftIcon: <Plus size={17} color={colors.white} strokeWidth={2.4} />,
              }}
            />
          ) : visible.length === 0 ? (
            <View className="items-center gap-1 py-16">
              <Body className="font-semibold">{t('lister.noMatches')}</Body>
              <Caption className="text-center">{t('lister.noMatchesBody')}</Caption>
            </View>
          ) : (
            visible.map((row, i) => (
              <AnimatedItem key={row.id} index={i}>
                <ListingCard
                  row={row}
                  onOpen={() => router.push({ pathname: '/my-listings/[id]', params: { id: row.id } })}
                  onAction={(a) => act({ id: row.id, title: row.title, status: row.status, purpose: row.purpose }, a)}
                />
              </AnimatedItem>
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
