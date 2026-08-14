import { useRouter } from 'expo-router';
import { ChevronLeft, Tag } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, SectionList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorView } from '@/components/errors/error-view';
import { PropertyCard } from '@/components/property-card';
import { Button } from '@/components/ui/button';
import { PropertyCardSkeleton } from '@/components/ui/skeleton';
import { Body, Caption, Heading } from '@/components/ui/typography';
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
      {/* Header */}
      <View className="flex-row items-center gap-3 px-5 pb-3 pt-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          className="h-10 w-10 items-center justify-center rounded-full bg-card-bg border border-card-border"
        >
          <ChevronLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
        <View className="flex-1">
          <Caption className="font-bold uppercase tracking-wider text-[10px] text-brand-primary">
            {t('discounts.eyebrow')}
          </Caption>
          <Heading level="h2">{t('discounts.title')}</Heading>
        </View>
      </View>

      {!hydrated ? (
        <View className="gap-4 px-5 pt-2">
          <PropertyCardSkeleton />
          <PropertyCardSkeleton />
        </View>
      ) : sections.length === 0 ? (
        <View className="flex-1 items-center justify-center px-10">
          {errorKind ? (
            <ErrorView kind={errorKind} variant="inline" onRetry={retry} retrying={retrying} />
          ) : (
            <View className="items-center gap-3">
              <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
                <Tag size={26} color={colors.brand.primary} strokeWidth={2} />
              </View>
              <Body className="text-center font-semibold">{t('discounts.empty')}</Body>
              <Caption className="text-center leading-[17px]">{t('discounts.emptyHint')}</Caption>
              <Button label={t('discounts.browseListings')} className="mt-1" onPress={() => router.push('/')} />
            </View>
          )}
        </View>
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
