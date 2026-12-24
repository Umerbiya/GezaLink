import {
  Bath,
  BedDouble,
  CookingPot,
  Handshake,
  Heart,
  Maximize,
  MapPin,
  Percent,
} from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ImageCarousel } from '@/components/molecules/image-carousel';
import { TrustBadges } from '@/components/badges/TrustBadges';
import { Badge } from '@/components/ui/badge';
import { DiscountCountdown } from '@/components/ui/discount-countdown';
import { cn } from '@/lib/cn';
import { formatPriceCompact } from '@/lib/format';
import { discountPercent, isDiscountActive } from '@/services/listings';
import { isFeatured, isPremium } from '@/lib/boost';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import type { Property } from '@/types/property';

const cardShadow = {
  shadowColor: '#000000',
  shadowOpacity: 0.06,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 6 },
  elevation: 2,
} as const;

function Metric({ icon: Icon, value }: { icon: IconComponent; value: string }) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-1.5">
      <Icon size={15} color={colors.ink.muted} strokeWidth={2} />
      <Text className="text-[12px] font-medium tracking-wide text-ink-muted">{value}</Text>
    </View>
  );
}

export interface PropertyFeedCardProps {
  property: Property;
  favorite?: boolean;
  onPress?: () => void;
  onToggleFavorite?: () => void;
  /** Count of currently-open negotiations on this listing (fetched separately; opt-in). */
  activeOfferCount?: number;
  className?: string;
}

/**
 * The discovery-feed card: a swipeable `expo-image` carousel with the price, title,
 * and specs pulled into the card body (below the photo) for consistent contrast on any
 * image. Memoized because it renders inside a virtualized list where the parent re-renders
 * on every map pan — reference-stable props keep off-screen rows cheap.
 */
export const PropertyFeedCard = memo(function PropertyFeedCard({
  property,
  favorite = false,
  onPress,
  onToggleFavorite,
  activeOfferCount,
  className,
}: PropertyFeedCardProps) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const gallery = property.images?.length ? property.images : [property.coverImage];
  const discountActive = isDiscountActive(property);
  const discountPct = discountPercent(property);

  return (
    // The card is NOT one Pressable: the photo pager owns touches on the photo (a tap opens the listing, a swipe
    // pages; see `image-carousel.tsx`), and the body below is the other tap target.
    <View
      className={cn('overflow-hidden rounded-card border border-card-border bg-card-bg', className)}
      style={cardShadow}
    >
      <ImageCarousel images={gallery} height={200} alt={property.title} onPress={onPress}>
        {/* Badges (top-left) — liquid-glass so photography stays clean. */}
        <View className="absolute left-3 top-3 flex-row flex-wrap gap-2">
          {discountActive && discountPct != null ? (
            <Badge
              tone="danger"
              label={`-${discountPct}%`}
              icon={<Percent size={12} color={colors.white} strokeWidth={2.5} />}
            />
          ) : null}
          {/* S4.5 (D17, R2): boost badges are status badges: a plain pill, never "verified". A Premium card is always labelled. */}
          {isFeatured(property) ? <Badge tone="gold" label={t('badges.listing.featured')} /> : null}
          {isPremium(property) ? <Badge tone="glassDark" label={t('badges.listing.premium')} /> : null}
          {/* D17: only a moderator-approved document earns a trust badge here, never the phone one. */}
          <TrustBadges badges={property.trustBadges} card variant="overlay" size="sm" />
        </View>

        {/* Save heart (top-right) */}
        {onToggleFavorite ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={favorite ? 'Remove from favorites' : 'Add to favorites'}
            onPress={onToggleFavorite}
            hitSlop={10}
            className="absolute right-3 top-3 h-9 w-9 items-center justify-center rounded-full bg-black/45"
            style={({ pressed }) => (pressed ? { opacity: 0.8 } : undefined)}
          >
            <Heart
              size={18}
              strokeWidth={2}
              color={favorite ? colors.danger : colors.white}
              fill={favorite ? colors.danger : 'transparent'}
            />
          </Pressable>
        ) : null}
      </ImageCarousel>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${property.title} in ${property.subcity}, ${property.city}`}
        onPress={onPress}
        className="gap-1.5 p-4"
        style={({ pressed }) => (pressed ? { opacity: 0.97 } : undefined)}
      >
        {/* Price — the visual hero, high-contrast dark ink (struck-through + discount price + countdown when a discount is active). */}
        {discountActive ? (
          <View className="flex-row flex-wrap items-baseline gap-2">
            <Text className="text-[13px] font-medium text-ink-muted line-through">
              {formatPriceCompact(property.price, property.priceUnit)}
            </Text>
            <Text className="text-[20px] font-bold tracking-tight text-danger">
              {formatPriceCompact(property.discountPrice as number, property.priceUnit)}
            </Text>
            <DiscountCountdown expiresAt={property.discountExpiresAt as string} />
          </View>
        ) : (
          <Text className="text-[20px] font-bold tracking-tight text-ink">
            {formatPriceCompact(property.price, property.priceUnit)}
          </Text>
        )}

        <Text className="text-[15px] font-semibold leading-[21px] text-ink" numberOfLines={2}>
          {property.title}
        </Text>

        <View className="flex-row items-center gap-1">
          <MapPin size={13} color={colors.ink.muted} strokeWidth={2} />
          <Text className="text-[12px] font-medium tracking-wide text-ink-muted" numberOfLines={1}>
            {property.subcity}, {property.city}
          </Text>
        </View>

        <View className="my-1.5 h-px bg-card-border" />

        <View className="flex-row items-center gap-5">
          {property.beds > 0 ? <Metric icon={BedDouble} value={`${property.beds}`} /> : null}
          {property.baths > 0 ? <Metric icon={Bath} value={`${property.baths}`} /> : null}
          {property.kitchens != null && property.kitchens > 0 ? (
            <Metric icon={CookingPot} value={`${property.kitchens}`} />
          ) : null}
          <Metric icon={Maximize} value={`${property.areaSqm}m²`} />
        </View>

        {activeOfferCount != null && activeOfferCount > 0 ? (
          <View className="flex-row items-center gap-1.5 pt-0.5">
            <Handshake size={13} color={colors.brand.primary} strokeWidth={2} />
            <Text className="text-[12px] font-medium text-brand-primary">
              {activeOfferCount} {activeOfferCount === 1 ? 'person is' : 'people are'} negotiating
            </Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
});
