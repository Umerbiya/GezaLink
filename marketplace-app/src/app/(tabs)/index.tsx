import BottomSheet, { useBottomSheetScrollableCreator } from '@gorhom/bottom-sheet';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import {
  Building,
  Building2,
  CalendarCheck,
  House,
  List,
  Map,
  MapPin,
  Percent,
  Search,
  Store,
  Trees,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PropertyFeedCard } from '@/components/molecules/property-feed-card';
import { useTabBarHeight } from '@/components/navigation/use-tab-bar-height';
import { DiscoveryMap, type MapPin as Pin } from '@/components/organisms/discovery-map';
import { type ChipOption, FilterChips } from '@/components/ui/filter-chips';
import { PropertyCardSkeleton } from '@/components/ui/skeleton';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatPriceCompact } from '@/lib/format';
import { hasCoords, listingsInBounds, type MapBounds } from '@/lib/geo';
import { useAppointments } from '@/providers/appointments-provider';
import { useFavorites } from '@/providers/favorites-provider';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { isDiscountActive } from '@/services/listings';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { Property, PropertyType } from '@/types/property';

const ENDING_SOON_WINDOW_MS = 24 * 60 * 60 * 1000;

const propertyTypes: ChipOption[] = [
  { label: 'House', value: 'House', icon: House },
  { label: 'Apartment', value: 'Apartment', icon: Building2 },
  { label: 'Condo', value: 'Condo', icon: Building },
  { label: 'Land', value: 'Land', icon: Trees },
  { label: 'Commercial', value: 'Commercial', icon: Store },
];

// ─── View Toggle Pill ─────────────────────────────────────────────────────────

function ViewToggle({
  mode,
  onToggle,
}: {
  mode: 'list' | 'map';
  onToggle: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const indicatorX = useSharedValue(mode === 'list' ? 0 : 1);

  useEffect(() => {
    indicatorX.value = withSpring(mode === 'list' ? 0 : 1, {
      damping: 16,
      stiffness: 160,
    });
  }, [mode, indicatorX]);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indicatorX.value * 42 }],
  }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={mode === 'list' ? t('discovery.switchToMap') : t('discovery.switchToList')}
      accessibilityHint={t('discovery.mapToggleHint')}
      onPress={onToggle}
      className="flex-row items-center rounded-pill bg-card-bg/95 p-1"
      style={{
        shadowColor: '#000',
        shadowOpacity: 0.12,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 4,
      }}
    >
      {/* Animated indicator pill */}
      <Animated.View
        style={[
          {
            position: 'absolute',
            left: 4,
            width: 38,
            height: 32,
            borderRadius: 999,
            backgroundColor: colors.brand.primary,
          },
          indicatorStyle,
        ]}
      />
      <View className="h-8 w-[38px] items-center justify-center">
        <List
          size={16}
          strokeWidth={2.2}
          color={mode === 'list' ? colors.white : colors.ink.muted}
        />
      </View>
      <View className="h-8 w-[42px] items-center justify-center">
        <Map
          size={16}
          strokeWidth={2.2}
          color={mode === 'map' ? colors.white : colors.ink.muted}
        />
      </View>
    </Pressable>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function DiscoveryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useTabBarHeight();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { listings, query, hydrated, reload } = useListings();
  const { nextAppointment } = useAppointments();
  const colors = useThemeColors();
  const { t } = useTranslation();

  const [mode, setMode] = useState<'list' | 'map'>('list');
  const [types, setTypes] = useState<string[]>([]);
  const [bounds, setBounds] = useState<MapBounds | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // `now` drives the "starts in N min" countdown on the viewing banner. Reading
  // Date.now() directly during render is an impure call (react-hooks/purity), so
  // it's sampled in an effect and refreshed every minute instead.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  // ── Shared state for both views ────────────────────────────────

  const filtered = useMemo(
    () => query({ types: types as PropertyType[] }),
    [query, types],
  );

  const pins = useMemo<Pin[]>(
    () =>
      filtered.filter(hasCoords).map((l) => ({
        id: l.id,
        price: formatPriceCompact(l.price, l.priceUnit),
        lat: l.lat,
        lng: l.lng,
        showMap: l.showMap === true,
      })),
    [filtered],
  );

  const visible = useMemo(
    () => listingsInBounds(filtered, bounds),
    [filtered, bounds],
  );

  // Discounts visibility — today's Discounts screen has no other entry point besides the
  // Account menu, so a compact banner here gives it a real chance of being seen.
  const activeDiscounts = useMemo(() => listings.filter((l) => isDiscountActive(l, now)), [listings, now]);
  const endingSoonCount = useMemo(
    () => activeDiscounts.filter((l) => new Date(l.discountExpiresAt as string).getTime() - now <= ENDING_SOON_WINDOW_MS).length,
    [activeDiscounts, now],
  );

  // ── Navigation ─────────────────────────────────────────────────

  const openListing = useCallback(
    (id: string) => router.push({ pathname: '/listing/[id]', params: { id } }),
    [router],
  );

  // ── Pull-to-refresh (list mode) ───────────────────────────────

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  // ── Toggle handler ─────────────────────────────────────────────

  const handleToggle = useCallback(() => {
    setMode((m) => (m === 'list' ? 'map' : 'list'));
  }, []);

  // ── Cross-fade animation ───────────────────────────────────────

  const listOpacity = useSharedValue(1);
  const mapOpacity = useSharedValue(0);

  useEffect(() => {
    if (mode === 'list') {
      listOpacity.value = withTiming(1, { duration: 280 });
      mapOpacity.value = withTiming(0, { duration: 220 });
    } else {
      listOpacity.value = withTiming(0, { duration: 220 });
      mapOpacity.value = withTiming(1, { duration: 280 });
    }
  }, [mode, listOpacity, mapOpacity]);

  const listAnimatedStyle = useAnimatedStyle(() => ({
    opacity: listOpacity.value,
  }));

  const mapAnimatedStyle = useAnimatedStyle(() => ({
    opacity: mapOpacity.value,
  }));

  // ── List view renderer ─────────────────────────────────────────

  const renderItem = useCallback(
    ({ item }: { item: Property }) => (
      <PropertyFeedCard
        property={item}
        favorite={isFavorite(item.id)}
        onToggleFavorite={() => toggleFavorite(item.id)}
        onPress={() => openListing(item.id)}
      />
    ),
    [isFavorite, toggleFavorite, openListing],
  );

  // ── Map view refs ──────────────────────────────────────────────

  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ['14%', '52%', '92%'], []);
  const renderBottomSheetScrollable = useBottomSheetScrollableCreator();

  const mapRenderItem = useCallback(
    ({ item }: { item: Property }) => (
      <PropertyFeedCard
        property={item}
        favorite={isFavorite(item.id)}
        onToggleFavorite={() => toggleFavorite(item.id)}
        onPress={() => openListing(item.id)}
      />
    ),
    [isFavorite, toggleFavorite, openListing],
  );

  return (
    <View className="flex-1 bg-neutral-bg">
      {/* ═══════════════════════════════════════════════════════════
          MAP VIEW — always mounted but opacity-controlled for
          smooth transitions (WebView survives toggle without reload)
          ═══════════════════════════════════════════════════════════ */}
      <Animated.View
        style={[
          { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
          mapAnimatedStyle,
        ]}
        pointerEvents={mode === 'map' ? 'auto' : 'none'}
      >
        <DiscoveryMap pins={pins} onBoundsChange={setBounds} onSelect={openListing} />

        {/* Map bottom sheet feed */}
        <BottomSheet
          ref={sheetRef}
          index={mode === 'map' ? 1 : 0}
          snapPoints={snapPoints}
          enableDynamicSizing={false}
          backgroundStyle={{ backgroundColor: colors.card.bg }}
          handleIndicatorStyle={{ backgroundColor: colors.ink.muted }}
        >
          <View className="border-b border-card-border px-5 pb-3">
            <Heading level="h3">{t('discovery.homesInArea', { count: visible.length })}</Heading>
            <Caption className="mt-0.5">{t('discovery.panMapHint')}</Caption>
          </View>
          <View className="py-2">
            <FilterChips options={propertyTypes} value={types} onChange={setTypes} />
          </View>

          <FlashList
            data={visible}
            keyExtractor={(item) => item.id}
            renderItem={mapRenderItem}
            showsVerticalScrollIndicator={false}
            renderScrollComponent={renderBottomSheetScrollable}
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingTop: 8,
              paddingBottom: insets.bottom + 32,
            }}
            ItemSeparatorComponent={() => <View className="h-4" />}
            ListEmptyComponent={
              !hydrated ? (
                <View className="gap-4">
                  <PropertyCardSkeleton />
                  <PropertyCardSkeleton />
                </View>
              ) : (
                <View className="items-center gap-1 rounded-card border border-card-border bg-card-bg py-12">
                  <Body className="font-semibold">{t('discovery.noHomesHere')}</Body>
                  <Caption>{t('discovery.tryZoomOut')}</Caption>
                </View>
              )
            }
          />
        </BottomSheet>
      </Animated.View>

      {/* ═══════════════════════════════════════════════════════════
          LIST VIEW — the default, modern feed
          ═══════════════════════════════════════════════════════════ */}
      <Animated.View
        style={[{ flex: 1 }, listAnimatedStyle]}
        pointerEvents={mode === 'list' ? 'auto' : 'none'}
      >
        {/* Header */}
        <View
          style={{ paddingTop: insets.top + 8 }}
          className="bg-neutral-bg px-5 pb-3"
        >
          <View className="flex-row items-center justify-between">
            <View>
              <Caption className="text-brand-primary font-bold uppercase tracking-widest text-[10px]">
                {t('discovery.eyebrow')}
              </Caption>
              <Heading level="h2">{t('discovery.title')}</Heading>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('discovery.searchA11y')}
              onPress={() => router.push('/search')}
              className="h-10 w-10 items-center justify-center rounded-full bg-card-bg border border-card-border"
              style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
            >
              <Search size={18} color={colors.ink.DEFAULT} strokeWidth={2} />
            </Pressable>
          </View>

          {/* Location pill */}
          <View className="mt-3 flex-row items-center gap-1.5">
            <MapPin size={14} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="font-semibold text-ink">{t('discovery.location')}</Caption>
          </View>
        </View>

        {/* Filter chips */}
        <View className="py-2">
          <FilterChips options={propertyTypes} value={types} onChange={setTypes} />
        </View>

        {/* Today's Viewing banner */}
        {nextAppointment && nextAppointment.scheduledAt - now < 24 * 60 * 60 * 1000 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/listing/[id]', params: { id: nextAppointment.listingId } })}
            className="mx-5 mb-3 flex-row items-center gap-3 rounded-card border border-brand-primary/20 bg-brand-tint p-4"
            style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
          >
            <View className="h-11 w-11 items-center justify-center rounded-full bg-brand-primary/15">
              <CalendarCheck size={20} color={colors.brand.primary} strokeWidth={2} />
            </View>
            <View className="flex-1">
              <Caption className="font-bold uppercase tracking-wider text-[10px] text-brand-primary">
                {new Date(nextAppointment.scheduledAt).toDateString() === new Date().toDateString()
                  ? t('discovery.todaysViewing', {
                      minutes: Math.max(1, Math.round((nextAppointment.scheduledAt - now) / 60000)),
                    })
                  : t('discovery.upcomingViewingTomorrow')}
              </Caption>
              <Body className="font-semibold text-[14px] mt-0.5">{nextAppointment.listingTitle}</Body>
            </View>
            <View className="rounded-field bg-brand-primary px-3 py-1.5">
              <Caption className="font-bold text-white text-[11px]">{t('discovery.open')}</Caption>
            </View>
          </Pressable>
        ) : null}

        {/* Discounts banner */}
        {activeDiscounts.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/discounts')}
            className="mx-5 mb-3 flex-row items-center gap-3 rounded-card border border-danger/20 bg-danger-bg p-4"
            style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
          >
            <View className="h-11 w-11 items-center justify-center rounded-full bg-danger/15">
              <Percent size={20} color={colors.danger} strokeWidth={2} />
            </View>
            <View className="flex-1">
              <Caption className="font-bold uppercase tracking-wider text-[10px] text-danger">
                {t('discovery.discountsEyebrow')}
              </Caption>
              <Body className="font-semibold text-[14px] mt-0.5">
                {endingSoonCount > 0
                  ? t(endingSoonCount === 1 ? 'discovery.discountsEndingSoonOne' : 'discovery.discountsEndingSoonOther', {
                      count: endingSoonCount,
                    })
                  : t(activeDiscounts.length === 1 ? 'discovery.discountsActiveOne' : 'discovery.discountsActiveOther', {
                      count: activeDiscounts.length,
                    })}
              </Body>
            </View>
            <View className="rounded-field bg-danger px-3 py-1.5">
              <Caption className="font-bold text-white text-[11px]">{t('discovery.open')}</Caption>
            </View>
          </Pressable>
        ) : null}

        {/* Results count */}
        <View className="flex-row items-center justify-between px-5 pb-2">
          <Caption className="text-ink-secondary">
            {t(filtered.length === 1 ? 'discovery.listingsCountOne' : 'discovery.listingsCountOther', {
              count: filtered.length,
            })}
          </Caption>
        </View>

        {/* Feed */}
        <FlashList
          data={filtered}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: 20,
            paddingTop: 4,
            paddingBottom: tabBarHeight + 16,
          }}
          ItemSeparatorComponent={() => <View className="h-4" />}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.brand.primary}
            />
          }
          ListEmptyComponent={
            !hydrated ? (
              <View className="gap-4">
                <PropertyCardSkeleton />
                <PropertyCardSkeleton />
                <PropertyCardSkeleton />
              </View>
            ) : (
              <View className="items-center gap-2 rounded-card border border-card-border bg-card-bg py-16">
                <Body className="font-semibold">{t('discovery.noListingsFound')}</Body>
                <Caption>{t('discovery.clearFiltersHint')}</Caption>
              </View>
            )
          }
        />
      </Animated.View>

      {/* ═══════════════════════════════════════════════════════════
          FLOATING TOGGLE (always visible, above both views)
          ═══════════════════════════════════════════════════════════ */}
      <Animated.View
        entering={FadeIn.delay(300).duration(250)}
        style={{
          position: 'absolute',
          top: insets.top + (mode === 'map' ? 12 : 8),
          right: mode === 'map' ? 16 : 68,
        }}
      >
        <ViewToggle mode={mode} onToggle={handleToggle} />
      </Animated.View>

      {/* Map-only floating location pill (top-left) */}
      {mode === 'map' && (
        <Animated.View
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(150)}
          style={{ position: 'absolute', top: insets.top + 12, left: 16 }}
        >
          <View
            className="flex-row items-center gap-1.5 rounded-pill bg-card-bg/95 px-4 py-2"
            style={{
              shadowColor: '#000',
              shadowOpacity: 0.1,
              shadowRadius: 6,
              shadowOffset: { width: 0, height: 2 },
              elevation: 3,
            }}
          >
            <MapPin size={15} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="font-semibold text-ink">{t('discovery.location')}</Caption>
          </View>
        </Animated.View>
      )}
    </View>
  );
}
