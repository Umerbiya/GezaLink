import BottomSheet, { useBottomSheetScrollableCreator } from '@gorhom/bottom-sheet';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { Building, Building2, House, MapPin, Search, Store, Trees } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PropertyFeedCard } from '@/components/molecules/property-feed-card';
import { DiscoveryMap, type MapPin as Pin } from '@/components/organisms/discovery-map';
import { type ChipOption, FilterChips } from '@/components/ui/filter-chips';
import { PropertyCardSkeleton } from '@/components/ui/skeleton';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatPrice } from '@/lib/format';
import { hasCoords, listingsInBounds, type MapBounds } from '@/lib/geo';
import { useFavorites } from '@/providers/favorites-provider';
import { useListings } from '@/providers/listings-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { Property, PropertyType } from '@/types/property';

const propertyTypes: ChipOption[] = [
  { label: 'House', value: 'House', icon: House },
  { label: 'Apartment', value: 'Apartment', icon: Building2 },
  { label: 'Condo', value: 'Condo', icon: Building },
  { label: 'Land', value: 'Land', icon: Trees },
  { label: 'Commercial', value: 'Commercial', icon: Store },
];

/**
 * Interactive Discovery — a full-screen Leaflet map with a draggable feed that re-queries
 * live as the map pans. Type chips filter both the pins and the feed; a bounds message from
 * the map narrows the feed to what's currently on screen.
 */
export default function DiscoveryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { query, hydrated } = useListings();
  const colors = useThemeColors();

  const [types, setTypes] = useState<string[]>([]);
  const [bounds, setBounds] = useState<MapBounds | null>(null);

  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ['14%', '52%', '92%'], []);

  // Bridges FlashList into the sheet's scroll/gesture handling (the deprecated
  // `BottomSheetFlashList` replacement). Pass it as FlashList's `renderScrollComponent`.
  const renderBottomSheetScrollable = useBottomSheetScrollableCreator();

  // Type-filtered universe drives both the map pins and the feed, keeping them consistent.
  const filtered = useMemo(() => query({ types: types as PropertyType[] }), [query, types]);

  const pins = useMemo<Pin[]>(
    () =>
      filtered.filter(hasCoords).map((l) => ({
        id: l.id,
        price: formatPrice(l.price, l.priceUnit),
        lat: l.lat,
        lng: l.lng,
      })),
    [filtered],
  );

  // The visible feed = type-filtered listings clipped to the current viewport.
  const visible = useMemo(() => listingsInBounds(filtered, bounds), [filtered, bounds]);

  const openListing = useCallback(
    (id: string) => router.push({ pathname: '/listing/[id]', params: { id } }),
    [router],
  );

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

  return (
    <View className="flex-1 bg-neutral-bg">
      {/* Full-screen map */}
      <DiscoveryMap pins={pins} onBoundsChange={setBounds} onSelect={openListing} />

      {/* Floating top bar — location + search entry */}
      <View style={{ paddingTop: insets.top + 8 }} className="absolute inset-x-0 top-0 flex-row items-center gap-2 px-4">
        <View className="flex-row items-center gap-1.5 rounded-pill bg-card-bg/95 px-4 py-2 shadow-sm">
          <MapPin size={15} color={colors.brand.primary} strokeWidth={2} />
          <Caption className="font-semibold text-ink">Addis Ababa</Caption>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Search listings"
          onPress={() => router.push('/search')}
          className="ml-auto h-10 w-10 items-center justify-center rounded-full bg-card-bg/95 shadow-sm"
          style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
        >
          <Search size={18} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
      </View>

      {/* Draggable feed */}
      <BottomSheet
        ref={sheetRef}
        index={1}
        snapPoints={snapPoints}
        enableDynamicSizing={false}
        backgroundStyle={{ backgroundColor: colors.card.bg }}
        handleIndicatorStyle={{ backgroundColor: colors.ink.muted }}
      >
        {/* Non-scrolling header */}
        <View className="border-b border-card-border px-5 pb-3">
          <Heading level="h3">{visible.length} homes in this area</Heading>
          <Caption className="mt-0.5">Pan the map to explore other neighborhoods</Caption>
        </View>
        <View className="py-2">
          <FilterChips options={propertyTypes} value={types} onChange={setTypes} />
        </View>

        <FlashList
          data={visible}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          // Route FlashList through the bottom-sheet scroll bridge so drag/scroll hand-off works.
          renderScrollComponent={renderBottomSheetScrollable}
          // FlashList v2 recycles rows, so container `gap` isn't applied — use a separator for
          // the 16px rhythm; padding stays on the container.
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
          ItemSeparatorComponent={() => <View className="h-4" />}
          ListEmptyComponent={
            !hydrated ? (
              <View className="gap-4">
                <PropertyCardSkeleton />
                <PropertyCardSkeleton />
              </View>
            ) : (
              <View className="items-center gap-1 rounded-card border border-card-border bg-card-bg py-12">
                <Body className="font-semibold">No homes match here</Body>
                <Caption>Try zooming out or clearing a filter.</Caption>
              </View>
            )
          }
        />
      </BottomSheet>
    </View>
  );
}
