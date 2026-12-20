import { ActivityIndicator, Pressable, View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { useThemeColors } from '@/theme/use-theme-colors';
import { useTranslation } from '@/providers/locale-provider';
import { FEED_PAGE_SIZE } from '@/services/api/listings-repo';

/**
 * The foot of a paged list: a spinner while the next page loads, "couldn't load" with Retry when it failed (the list does not ask again
 * by itself), and, once the last page is in and the person has scrolled past the first, a line saying that is all. One place, so the
 * Home feed and the Search results end the same way.
 */
export function FeedFooter({
  loadingMore,
  moreFailed,
  hasMore,
  count,
  onRetry,
}: {
  loadingMore: boolean;
  moreFailed: boolean;
  hasMore: boolean;
  /** Listings in the list, the Premium strip included. */
  count: number;
  onRetry: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useTranslation();

  if (loadingMore) return <ActivityIndicator className="py-6" color={colors.brand.primary} accessibilityLabel={t('common.loading')} />;
  if (moreFailed) {
    return (
      <View className="items-center gap-2 py-6" accessibilityRole="alert">
        <Caption>{t('feed.loadMoreFailed')}</Caption>
        <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8}>
          <Caption className="font-semibold text-brand-primary">{t('common.retry')}</Caption>
        </Pressable>
      </View>
    );
  }
  if (!hasMore && count > FEED_PAGE_SIZE) {
    return (
      <View className="items-center py-6" testID="feed-end">
        <Caption>{t('feed.endOfList', { count: count.toLocaleString() })}</Caption>
      </View>
    );
  }
  return null;
}
