import type { ComponentType } from 'react';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { CalendarDays, MessageSquare, Phone, Tag } from 'lucide-react-native';

import { Button } from '@/components/ui/button';
import { Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';

type IconComponent = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export interface ListingBarAction {
  label: string;
  onPress: () => void;
  loading?: boolean;
}

export interface ListingFabAction {
  /** Short label shown while the button is expanded; also the accessibility label. */
  label: string;
  onPress: () => void;
}

export interface ListingActionBarProps {
  bottomInset: number;
  /** "Message" — the footer's filled action. Omit when messaging is off. */
  message?: ListingBarAction;
  /** "Show phone" — the footer's outlined action. Omit when the reveal is off or the lister offers no phone channel. */
  phone?: ListingBarAction;
  /** Shown above the footer row (e.g. "This listing is under offer"). */
  caption?: string;
  /** Floating "Make an offer". Omit when offers are off or the listing is under offer. */
  offer?: ListingFabAction;
  /** Floating "Request a viewing". Omit when viewings are off. */
  viewing?: ListingFabAction;
  /** Floating buttons are shown (scrolling up / near the top) or hidden (scrolling down). */
  fabsVisible: boolean;
  /** Floating buttons show icon + label (top of the page) or the icon only. */
  fabsExpanded: boolean;
}

const FAB_SIZE = 52;

/**
 * The listing screen's docked actions: a footer with Message | Show phone in one row, and above it the
 * floating Make an offer / Request a viewing buttons, which collapse to icons on scroll and hide on scroll down.
 * The root passes touches through everywhere except the buttons themselves.
 */
export function ListingActionBar({
  bottomInset,
  message,
  phone,
  caption,
  offer,
  viewing,
  fabsVisible,
  fabsExpanded,
}: ListingActionBarProps) {
  const hasFooter = Boolean(message || phone);
  const hasFabs = Boolean(offer || viewing);
  if (!hasFooter && !hasFabs && !caption) return null;

  const onlyOne = !(message && phone);

  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 bottom-0">
      {hasFabs ? (
        <FabStack offer={offer} viewing={viewing} visible={fabsVisible} expanded={fabsExpanded} />
      ) : null}

      {hasFooter || caption ? (
        <View
          style={{ paddingBottom: Math.max(bottomInset, 12) }}
          className="border-t border-card-border bg-neutral-bg px-5 pt-3"
        >
          {caption ? <Caption className="mb-2 text-center text-ink-muted">{caption}</Caption> : null}
          {hasFooter ? <FooterRow message={message} phone={phone} onlyOne={onlyOne} /> : null}
        </View>
      ) : null}
    </View>
  );
}

function FooterRow({
  message,
  phone,
  onlyOne,
}: {
  message?: ListingBarAction;
  phone?: ListingBarAction;
  onlyOne: boolean;
}) {
  const colors = useThemeColors();
  return (
    <View className="flex-row gap-3">
      {message ? (
        <View className="flex-1">
          <Button
            label={message.label}
            variant="primary"
            size="lg"
            fullWidth
            loading={message.loading}
            leftIcon={<MessageSquare size={18} color={colors.white} strokeWidth={2} />}
            onPress={message.onPress}
          />
        </View>
      ) : null}
      {phone ? (
        <View className="flex-1">
          <Button
            label={phone.label}
            // alone in the row it is the primary action; beside Message it is the outlined second one
            variant={onlyOne ? 'primary' : 'outline'}
            size="lg"
            fullWidth
            loading={phone.loading}
            leftIcon={<Phone size={18} color={onlyOne ? colors.white : colors.brand.primary} strokeWidth={2} />}
            onPress={phone.onPress}
          />
        </View>
      ) : null}
    </View>
  );
}

function FabStack({
  offer,
  viewing,
  visible,
  expanded,
}: {
  offer?: ListingFabAction;
  viewing?: ListingFabAction;
  visible: boolean;
  expanded: boolean;
}) {
  const colors = useThemeColors();
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(1);

  useEffect(() => {
    progress.value = withTiming(visible ? 1 : 0, { duration: reduceMotion ? 0 : 180 });
  }, [visible, reduceMotion, progress]);

  const style = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateX: (1 - progress.value) * 88 }],
  }));

  return (
    <Animated.View
      // a hidden stack must not catch taps; the Animated wrapper passes the rest through
      pointerEvents={visible ? 'box-none' : 'none'}
      style={style}
      className="mb-4 items-end gap-3 px-5"
    >
      {offer ? (
        <Fab
          action={offer}
          expanded={expanded}
          reduceMotion={reduceMotion}
          icon={Tag}
          iconColor={colors.white}
          className="bg-brand-primary"
          labelClassName="text-white"
        />
      ) : null}
      {viewing ? (
        <Fab
          action={viewing}
          expanded={expanded}
          reduceMotion={reduceMotion}
          icon={CalendarDays}
          iconColor={colors.brand.primary}
          className="border border-card-border bg-card-bg"
          labelClassName="text-ink"
        />
      ) : null}
    </Animated.View>
  );
}

function Fab({
  action,
  expanded,
  reduceMotion,
  icon: Icon,
  iconColor,
  className,
  labelClassName,
}: {
  action: ListingFabAction;
  expanded: boolean;
  reduceMotion: boolean;
  icon: IconComponent;
  iconColor: string;
  className: string;
  labelClassName: string;
}) {
  return (
    // the layout transition animates the width as the label comes and goes
    <Animated.View layout={reduceMotion ? undefined : LinearTransition.duration(180)} style={SHADOW}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        hitSlop={6}
        onPress={action.onPress}
        style={({ pressed }) => ({ height: FAB_SIZE, minWidth: FAB_SIZE, opacity: pressed ? 0.85 : 1 })}
        className={cn('flex-row items-center justify-center gap-2 rounded-pill', expanded ? 'px-5' : 'px-0', className)}
      >
        <Icon size={20} color={iconColor} strokeWidth={2} />
        {expanded ? (
          <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(120)} exiting={reduceMotion ? undefined : FadeOut.duration(80)}>
            <Text numberOfLines={1} className={cn('text-[15px] font-semibold', labelClassName)}>
              {action.label}
            </Text>
          </Animated.View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

const SHADOW = {
  shadowColor: '#000',
  shadowOpacity: 0.18,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 3 },
  elevation: 5,
} as const;
