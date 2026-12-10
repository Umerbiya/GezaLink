import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { Heart } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorView } from '@/components/errors/error-view';
import { PropertyCard } from '@/components/property-card';
import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useFavorites } from '@/providers/favorites-provider';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import { useTabBarHeight } from '@/components/navigation/use-tab-bar-height';

export default function FavoritesScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { favorites, isFavorite, toggleFavorite, hydrated, errorKind, retry, retrying } = useFavorites();
  const { getById, reload, ensureListings } = useListings();
  const tabBarHeight = useTabBarHeight();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };

  // A favorite can be on a page of the feed that is not loaded (the feed pages 50 at a time): fetch those by id.
  useEffect(() => {
    if (favorites.length > 0) void ensureListings(favorites);
  }, [favorites, ensureListings]);

  const listings = favorites
    .map((id) => getById(id))
    .filter((p): p is NonNullable<typeof p> => p !== undefined);

  const openListing = (id: string) => router.push({ pathname: '/listing/[id]', params: { id } });

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="px-5 pb-1 pt-3">
        <Heading level="h2">{t('favorites.title')}</Heading>
        <Caption className="mt-1">
          {t(listings.length === 1 ? 'favorites.countOne' : 'favorites.countOther', {
            count: listings.length,
          })}
        </Caption>
      </View>

      {hydrated && listings.length === 0 ? (
        <View className="flex-1 items-center justify-center px-10">
          {errorKind ? (
            <ErrorView kind={errorKind} variant="inline" onRetry={retry} retrying={retrying} />
          ) : (
            <View className="items-center gap-3">
              <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
                <Heart size={26} color={colors.brand.primary} strokeWidth={2} />
              </View>
              <Body className="text-center font-semibold">{t('favorites.empty')}</Body>
              <Caption className="text-center leading-[17px]">{t('favorites.emptyHint')}</Caption>
              <Button label={t('favorites.browseListings')} className="mt-1" onPress={() => router.push('/')} />
            </View>
          )}
        </View>
      ) : (
        <FlashList
          data={listings}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          // FlashList v2 recycles rows, so container `gap` isn't applied between them — use a
          // separator for the 16px rhythm (contentContainerStyle keeps the outer padding).
          contentContainerStyle={{ padding: 20, paddingBottom: tabBarHeight + 8 }}
          ItemSeparatorComponent={() => <View className="h-4" />}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />
          }
          renderItem={({ item, index }) => (
            <PropertyCard
              index={index}
              property={item}
              favorite={isFavorite(item.id)}
              onToggleFavorite={() => toggleFavorite(item.id)}
              onPress={() => openListing(item.id)}
            />
          )}
        />
      )}
    </SafeAreaView>
  );
}
