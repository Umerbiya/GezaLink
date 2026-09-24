import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import type { IconComponent } from '@/types/icon';
import { useThemeColors } from '@/theme/use-theme-colors';

export interface EmptyStateAction {
  label: string;
  onPress: () => void;
  leftIcon?: ReactNode;
  loading?: boolean;
}

export interface EmptyStateProps {
  /** Lucide icon shown in the tinted circular container. */
  icon: IconComponent;
  /** Primary line — what the empty list means. */
  title: string;
  /** Secondary line — what the user can do about it. */
  description?: string;
  /** Optional call-to-action rendered as the standard primary `Button`. */
  action?: EmptyStateAction;
  /** Optional extra node under the action (e.g. an inline error line). */
  footer?: ReactNode;
  /**
   * `screen` — fills the remaining space and centers vertically (default).
   * `inline` — a self-contained bordered card, for a list's `ListEmptyComponent`.
   */
  variant?: 'screen' | 'inline';
  className?: string;
}

/**
 * The single zero-data placeholder for every list/collection screen. Fixes the
 * icon container size, the title/description type scale and tone, spacing, and
 * the action button so "no listings", "no offers", "no saved searches" etc. all
 * render identically.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  footer,
  variant = 'screen',
  className,
}: EmptyStateProps) {
  const colors = useThemeColors();

  return (
    <View
      className={cn(
        'items-center gap-3 px-10',
        variant === 'screen'
          ? 'flex-1 justify-center'
          : 'rounded-card border border-card-border bg-card-bg py-16',
        className,
      )}
    >
      <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
        <Icon size={26} color={colors.brand.primary} strokeWidth={2} />
      </View>
      <Body className="text-center font-semibold">{title}</Body>
      {description ? (
        <Caption className="text-center leading-[18px] text-ink-secondary">{description}</Caption>
      ) : null}
      {action ? (
        <Button
          label={action.label}
          className="mt-1"
          leftIcon={action.leftIcon}
          loading={action.loading}
          onPress={action.onPress}
        />
      ) : null}
      {footer}
    </View>
  );
}
