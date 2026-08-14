import type { ReactNode } from 'react';
import { type LayoutChangeEvent, View } from 'react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export interface StickyFormFooterProps {
  children: ReactNode;
  className?: string;
  /** Floor for the bottom safe-area padding when the keyboard is hidden. */
  minBottomPadding?: number;
  /**
   * Reports how much of the footer stays visible above the keyboard once it's
   * open (its rendered height minus the bottom safe-area padding, which sinks
   * behind the keyboard — see below). Feed this into the sibling
   * `FormScrollView`'s `bottomOffset` (target gap above the keyboard) *and*
   * `extraKeyboardSpace` (scrollable room to actually reach it) — otherwise the
   * scroll view only knows to clear the keyboard itself, and scrolls a focused
   * field right to the keyboard's edge, exactly where this floating footer sits.
   */
  onHeightChange?: (height: number) => void;
}

/**
 * Persistent action bar pinned to the bottom of a form (submit buttons, or an
 * inline field like the offer counter box). Rides up with the keyboard instead
 * of being covered by it.
 *
 * `KeyboardStickyView`'s translateY is `keyboardHeight + offset.opened` (keyboard
 * height is already negative while open), so `opened: 0` would land this view's
 * *bottom edge* flush with the keyboard — including the bottom safe-area padding
 * that's baked into its height, which would then float as a visible gap between
 * the buttons and the keyboard. `opened: bottomPadding` pulls it back down by
 * exactly that padding so it sinks behind the (opaque) keyboard instead, leaving
 * the actual content flush.
 */
export function StickyFormFooter({
  children,
  className,
  minBottomPadding = 16,
  onHeightChange,
}: StickyFormFooterProps) {
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, minBottomPadding);

  const handleLayout = onHeightChange
    ? (e: LayoutChangeEvent) => onHeightChange(Math.max(0, e.nativeEvent.layout.height - bottomPadding))
    : undefined;

  return (
    <KeyboardStickyView offset={{ closed: 0, opened: bottomPadding }}>
      <View className={className} style={{ paddingBottom: bottomPadding }} onLayout={handleLayout}>
        {children}
      </View>
    </KeyboardStickyView>
  );
}
