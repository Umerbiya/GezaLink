import { useRouter } from 'expo-router';
import { Tag } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { RefreshControl, SectionList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorView } from '@/components/errors/error-view';
import { PropertyCard } from '@/components/property-card';
import { EmptyState } from '@/components/ui/empty-state';
import { ScreenHeader } from '@/components/ui/screen-header';
import { PropertyCardSkeleton } from '@/components/ui/skeleton';
import { Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useFavorites } from '@/providers/favorites-provider';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { buildDiscountSections, type DiscountSectionKey } from '@/services/listings';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { MessageKey } from '@/i18n/messages';

const SECTION_META: Record<DiscountSectionKey, { title: MessageKey; subtitle: MessageKey }> = {
  endingSoon: { title: 'discounts.section.endingSoon.title', subtitle: 'discounts.section.endingSoon.subtitle' },
  priceDrops: { title: 'discounts.section.priceDrops.title', subtitle: 'discounts.section.priceDrops.subtitle' },
};

export default function DiscountsScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { listings, hydrated, errorKind, reload, retry, retrying } = useListings();
  const { isFavorite, toggleFavorite } = useFavorites();
  const [refreshing, setRefreshing] = useState(false);

  const sections = buildDiscountSections(listings);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  const openListing = (id: string) => router.push({ pathname: '/listing/[id]', params: { id } });

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader
        title={t('discounts.title')}
        subtitle={t('discounts.eyebrow')}
        onBack={() => router.back()}
      />

      {!hydrated ? (
        <View className="gap-4 px-5 pt-4">
          <PropertyCardSkeleton />
          <PropertyCardSkeleton />
        </View>
      ) : sections.length === 0 ? (
        errorKind ? (
          <View className="flex-1 items-center justify-center px-10">
            <ErrorView kind={errorKind} variant="inline" onRetry={retry} retrying={retrying} />
          </View>
        ) : (
          <EmptyState
            icon={Tag}
            title={t('discounts.empty')}
            description={t('discounts.emptyHint')}
            action={{ label: t('discounts.browseListings'), onPress: () => router.push('/') }}
          />
        )
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ padding: 20, paddingTop: 8, paddingBottom: 32 }}
          ItemSeparatorComponent={() => <View className="h-4" />}
          renderSectionHeader={({ section }) => {
            const meta = SECTION_META[section.key];
            const isFirst = sections[0]?.key === section.key;
            return (
              <View className={cn('gap-0.5 pb-3', !isFirst && 'pt-6')}>
                <View className="flex-row items-center gap-2">
                  <Heading level="h3">{t(meta.title)}</Heading>
                  <View className="rounded-pill bg-brand-tint px-2 py-0.5">
                    <Caption className="font-bold text-brand-primary">{section.data.length}</Caption>
                  </View>
                </View>
                <Caption>{t(meta.subtitle)}</Caption>
              </View>
            );
          }}
          renderItem={({ item, index }) => (
            <PropertyCard
              index={index}
              property={item}
              favorite={isFavorite(item.id)}
              onToggleFavorite={() => toggleFavorite(item.id)}
              onPress={() => openListing(item.id)}
            />
          )}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />
          }
        />
      )}
    </SafeAreaView>
  );
}
