import { Image } from 'expo-image';
import {
  Bath,
  BedDouble,
  Building,
  Building2,
  CookingPot,
  Handshake,
  Heart,
  House,
  Maximize,
  MapPin,
  Percent,
  Store,
  Trees,
} from 'lucide-react-native';
import { useEffect } from 'react';
import { Pressable, type PressableProps, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { TrustBadges } from '@/components/badges/TrustBadges';
import { Badge } from '@/components/ui/badge';
import { DiscountCountdown } from '@/components/ui/discount-countdown';
import { cn } from '@/lib/cn';
import { formatPriceCompact } from '@/lib/format';
import { discountPercent, isDiscountActive } from '@/services/listings';
import { isFeatured, isPremium } from '@/lib/boost';
import { IMPRESSION_DWELL_MS, trackImpression } from '@/lib/listing-events';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import type { Property, PropertyType } from '@/types/property';

const typeIcon: Record<PropertyType, IconComponent> = {
  House,
  Apartment: Building2,
  Condo: Building,
  Land: Trees,
  Commercial: Store,
};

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

export interface PropertyCardProps extends Omit<PressableProps, 'style' | 'children'> {
  property: Property;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  /** Position in a list; staggers the entrance animation. */
  index?: number;
  /** Count of currently-open negotiations on this listing (fetched separately; opt-in). */
  activeOfferCount?: number;
  className?: string;
}

/** Premium property listing card with cover image, price, badges, metrics, and location. */
export function PropertyCard({
  property,
  favorite = false,
  onToggleFavorite,
  index = 0,
  activeOfferCount,
  className,
  ...rest
}: PropertyCardProps) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const TypeIcon = typeIcon[property.type];
  const discountActive = isDiscountActive(property);
  const discountPct = discountPercent(property);

  // S5.4: a card that stays mounted (the list draws only what is near the screen) for a moment is an impression for the lister's analytics.
  const boostSource = isFeatured(property) ? 'featured' : isPremium(property) ? 'premium' : 'organic';
  useEffect(() => {
    const t = setTimeout(() => trackImpression(property.id, boostSource), IMPRESSION_DWELL_MS);
    return () => clearTimeout(t);
  }, [property.id, boostSource]);

  return (
    <Animated.View entering={FadeInDown.springify().damping(18).delay(Math.min(index, 8) * 45)}>
      <Pressable
        testID="listing-card"
        accessibilityRole="button"
        accessibilityLabel={t('card.a11y', { title: property.title, subcity: property.subcity, city: property.city })}
        className={cn(
          'overflow-hidden rounded-card border border-card-border bg-card-bg',
          className,
        )}
        style={({ pressed }) => [cardShadow, pressed ? { opacity: 0.97 } : null]}
        {...rest}
      >
      {/* Cover image — clean, no scrim; overlays are translucent glass only. */}
      <View className="relative">
        <Image
          source={{ uri: property.coverImage }}
          style={{ width: '100%', height: 180 }}
          contentFit="cover"
          transition={150}
          cachePolicy="memory-disk"
          recyclingKey={property.coverImage}
          alt={t('card.photoOf', { title: property.title })}
        />

        {/* Badges (top-left) */}
        <View className="absolute left-3 top-3 flex-row flex-wrap gap-2">
          <Badge
            tone="glassDark"
            label={t(`wizard.type.${property.type.toLowerCase()}` as MessageKey)}
            icon={<TypeIcon size={13} color={colors.white} strokeWidth={2} />}
          />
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

        {/* Favorite heart (top-right) */}
        {onToggleFavorite ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(favorite ? 'listing.removeFavorite' : 'listing.addFavorite')}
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
      </View>

      {/* Body */}
      <View className="gap-1.5 p-4">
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
      </View>
    </Pressable>
    </Animated.View>
  );
}
