import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import {
  BadgeCheck,
  Bath,
  BedDouble,
  Building,
  Building2,
  Heart,
  House,
  Maximize,
  MapPin,
  Store,
  Trees,
  Zap,
} from 'lucide-react-native';
import { Pressable, type PressableProps, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { formatPrice } from '@/lib/format';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import type { Property, PropertyType } from '@/types/property';
import { Body, Caption, Heading } from './ui/typography';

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
      <Icon size={16} color={colors.ink.secondary} strokeWidth={2} />
      <Text className="text-[13px] font-medium text-ink-secondary">{value}</Text>
    </View>
  );
}

export interface PropertyCardProps extends Omit<PressableProps, 'style' | 'children'> {
  property: Property;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  /** Position in a list; staggers the entrance animation. */
  index?: number;
  className?: string;
}

/** Premium property listing card with cover image, price, badges, metrics, and location. */
export function PropertyCard({
  property,
  favorite = false,
  onToggleFavorite,
  index = 0,
  className,
  ...rest
}: PropertyCardProps) {
  const colors = useThemeColors();
  const TypeIcon = typeIcon[property.type];

  return (
    <Animated.View entering={FadeInDown.springify().damping(18).delay(Math.min(index, 8) * 45)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${property.title} in ${property.subcity}, ${property.city}`}
        className={cn(
          'overflow-hidden rounded-card border border-card-border bg-card-bg',
          className,
        )}
        style={({ pressed }) => [cardShadow, pressed ? { opacity: 0.97 } : null]}
        {...rest}
      >
      {/* Cover image with gradient overlay */}
      <View className="relative">
        <Image
          source={{ uri: property.coverImage }}
          style={{ width: '100%', height: 200 }}
          contentFit="cover"
          transition={220}
          alt={`Photo of ${property.title}`}
        />
        <LinearGradient
          colors={['transparent', 'rgba(0,0,0,0.55)']}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 104 }}
        />

        {/* Badges (top-left) */}
        <View className="absolute left-3 top-3 flex-row flex-wrap gap-2">
          <Badge
            tone="glass"
            label={property.type}
            icon={<TypeIcon size={13} color={colors.ink.DEFAULT} strokeWidth={2} />}
          />
          {property.boosted ? (
            <Badge
              tone="gold"
              label="Boosted"
              icon={<Zap size={12} color={colors.white} strokeWidth={2.5} />}
            />
          ) : null}
          {property.verified ? (
            <Badge
              tone="brand"
              label="Verified"
              icon={<BadgeCheck size={12} color={colors.white} strokeWidth={2.5} />}
            />
          ) : null}
        </View>

        {/* Favorite heart (top-right) */}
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

        {/* Price tag (bottom-left, over gradient) */}
        <View className="absolute bottom-3 left-4">
          <Heading level="h2" className="text-white">
            {formatPrice(property.price, property.priceUnit)}
          </Heading>
        </View>
      </View>

      {/* Body */}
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
    </Animated.View>
  );
}
