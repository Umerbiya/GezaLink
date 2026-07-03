import { ChevronDown } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Heading } from '@/components/ui/typography';
import { useThemeColors } from '@/theme/use-theme-colors';

export interface CollapsibleProps {
  title: string;
  /** Expanded on first render. */
  defaultOpen?: boolean;
  children: ReactNode;
}

/**
 * Accordion section: tap the header to expand/collapse the body, with a rotating chevron.
 *
 * Intentionally reanimated-free — animating `height` on the UI thread hard-crashes the app
 * in Expo Go on the New Architecture (see TO_BE_IMPLEMENTED H1). The body is conditionally
 * rendered instead; the chevron flips via a plain (non-animated) transform.
 */
export function Collapsible({ title, defaultOpen = true, children }: CollapsibleProps) {
  const colors = useThemeColors();
  const [open, setOpen] = useState(defaultOpen);

  return (
    <View className="gap-3 border-b border-card-border pb-4">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((prev) => !prev)}
        className="flex-row items-center justify-between"
        style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
      >
        <Heading level="h3">{title}</Heading>
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
          <ChevronDown size={20} color={colors.ink.secondary} strokeWidth={2} />
        </View>
      </Pressable>

      {open ? <View>{children}</View> : null}
    </View>
  );
}
