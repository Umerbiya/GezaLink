import { Image } from 'expo-image';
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
import { formatPriceCompact } from '@/lib/format';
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
      {/* Cover image — clean, no scrim; overlays are translucent glass only. */}
      <View className="relative">
        <Image
          source={{ uri: property.coverImage }}
          style={{ width: '100%', height: 180 }}
          contentFit="cover"
          transition={220}
          alt={`Photo of ${property.title}`}
        />

        {/* Badges (top-left) */}
        <View className="absolute left-3 top-3 flex-row flex-wrap gap-2">
          <Badge
            tone="glassDark"
            label={property.type}
            icon={<TypeIcon size={13} color={colors.white} strokeWidth={2} />}
          />
          {property.boosted ? (
            <Badge
              tone="glassDark"
              label="Boosted"
              icon={<Zap size={12} color={colors.white} strokeWidth={2.5} />}
            />
          ) : null}
          {property.verified ? (
            <Badge
              tone="glassDark"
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
        <Text className="text-[20px] font-bold tracking-tight text-ink">
          {formatPriceCompact(property.price, property.priceUnit)}
        </Text>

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
          <Metric icon={Maximize} value={`${property.areaSqm}m²`} />
        </View>
      </View>
    </Pressable>
    </Animated.View>
  );
}
