import { LinearGradient } from 'expo-linear-gradient';
import { BadgeCheck, Bath, BedDouble, Heart, Maximize, MapPin, Zap } from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, View } from 'react-native';

import { ImageCarousel } from '@/components/molecules/image-carousel';
import { Badge } from '@/components/ui/badge';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatPrice } from '@/lib/format';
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
      <Icon size={16} color={colors.ink.secondary} strokeWidth={2} />
      <Body className="text-[13px] font-medium text-ink-secondary">{value}</Body>
    </View>
  );
}

export interface PropertyFeedCardProps {
  property: Property;
  favorite?: boolean;
  onPress?: () => void;
  onToggleFavorite?: () => void;
  className?: string;
}

/**
 * The discovery-feed card: a swipeable `expo-image` carousel with price, beds/baths,
 * and a Save heart. Memoized because it renders inside a virtualized list where the
 * parent re-renders on every map pan — reference-stable props keep off-screen rows cheap.
 */
export const PropertyFeedCard = memo(function PropertyFeedCard({
  property,
  favorite = false,
  onPress,
  onToggleFavorite,
  className,
}: PropertyFeedCardProps) {
  const colors = useThemeColors();
  const gallery = property.images?.length ? property.images : [property.coverImage];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${property.title} in ${property.subcity}, ${property.city}`}
      onPress={onPress}
      className={cn('overflow-hidden rounded-card border border-card-border bg-card-bg', className)}
      style={({ pressed }) => [cardShadow, pressed ? { opacity: 0.97 } : null]}
    >
      <View className="relative">
        <ImageCarousel images={gallery} height={190} alt={property.title} />

        {/* Legibility scrim behind the price. `pointerEvents=none` keeps swipes on the carousel. */}
        <LinearGradient
          pointerEvents="none"
          colors={['transparent', 'rgba(0,0,0,0.55)']}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 96 }}
        />

        {/* Badges (top-left) */}
        <View className="absolute left-3 top-3 flex-row flex-wrap gap-2">
          {property.boosted ? (
            <Badge tone="gold" label="Boosted" icon={<Zap size={12} color={colors.white} strokeWidth={2.5} />} />
          ) : null}
          {property.verified ? (
            <Badge tone="brand" label="Verified" icon={<BadgeCheck size={12} color={colors.white} strokeWidth={2.5} />} />
          ) : null}
        </View>

        {/* Save heart (top-right) */}
        {onToggleFavorite ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={favorite ? 'Remove from favorites' : 'Add to favorites'}
            onPress={onToggleFavorite}
            hitSlop={8}
            className="absolute right-3 top-3 h-9 w-9 items-center justify-center rounded-full bg-card-bg/90"
            style={({ pressed }) => (pressed ? { opacity: 0.8 } : undefined)}
          >
            <Heart
              size={18}
              strokeWidth={2}
              color={favorite ? colors.danger : colors.ink.DEFAULT}
              fill={favorite ? colors.danger : 'transparent'}
            />
          </Pressable>
        ) : null}

        {/* Price (bottom-left, over scrim) */}
        <View className="absolute bottom-3 left-4">
          <Heading level="h2" className="text-white">
            {formatPrice(property.price, property.priceUnit)}
          </Heading>
        </View>
      </View>

      <View className="gap-2 p-4">
        <Body className="font-semibold" numberOfLines={1}>
          {property.title}
        </Body>

        <View className="flex-row items-center gap-1">
          <MapPin size={14} color={colors.ink.muted} strokeWidth={2} />
          <Caption className="text-ink-secondary">
            {property.subcity}, {property.city}
          </Caption>
        </View>

        <View className="my-1 h-px bg-card-border" />

        <View className="flex-row items-center gap-5">
          {property.beds > 0 ? <Metric icon={BedDouble} value={`${property.beds}`} /> : null}
          {property.baths > 0 ? <Metric icon={Bath} value={`${property.baths}`} /> : null}
          <Metric icon={Maximize} value={`${property.areaSqm}m²`} />
        </View>
      </View>
    </Pressable>
  );
});
