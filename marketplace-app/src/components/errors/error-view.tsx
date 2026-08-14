import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ERROR_CONTENT } from '@/components/errors/error-content';
import { Button } from '@/components/ui/button';
import { Body, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import type { AppErrorKind } from '@/lib/errors';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useOnReconnect } from '@/providers/network-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

/** Kinds where reconnecting is a plausible fix, so it's worth auto-retrying
 * instead of leaving the user stuck on a screen that would otherwise only
 * clear on a manual tap. `unexpected` (likely a code bug) and `maintenance`
 * (doesn't resolve via connectivity) are deliberately excluded. */
const AUTO_RETRY_ON_RECONNECT: ReadonlySet<AppErrorKind> = new Set([
  'no-internet',
  'timeout',
  'server-unavailable',
]);

export interface ErrorViewProps {
  kind: AppErrorKind;
  /** `full` takes over the whole screen (SafeAreaView + centered content); `inline`
   * is a compact card meant to sit inside a screen, e.g. a list's `ListEmptyComponent`. */
  variant?: 'full' | 'inline';
  /** Omit to hide the primary action button entirely (e.g. a kind with no
   * sensible recovery in this context). */
  onRetry?: () => void;
  /** Shows the button's loading state and disables it — pair with `useErrorRetry`. */
  retrying?: boolean;
  /** Overrides the default per-kind description, e.g. to surface a specific detail. */
  description?: string;
  className?: string;
}

/**
 * The single reusable error surface for every `AppErrorKind` — see
 * `error-content.ts` for the icon/copy/tone table. Handles its own primary
 * action per kind (retry / sign back in / go to Explore) so call sites don't
 * each reimplement "what does forbidden do when tapped."
 *
 * Not used by the root `ErrorBoundary` — that fallback must render before
 * providers (including this component's `useAuth`/`useTranslation`/`useNetwork`
 * dependencies) are guaranteed to exist; see `error-boundary.tsx`.
 */
export function ErrorView({
  kind,
  variant = 'full',
  onRetry,
  retrying = false,
  description,
  className,
}: ErrorViewProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const router = useRouter();
  const { signOut } = useAuth();
  const content = ERROR_CONTENT[kind];
  const { Icon } = content;

  // Keep the latest onRetry without re-subscribing the reconnect listener on
  // every render (retry identity commonly changes each render via useErrorRetry).
  const onRetryRef = useRef(onRetry);
  useEffect(() => {
    onRetryRef.current = onRetry;
  }, [onRetry]);
  useOnReconnect(() => {
    if (onRetryRef.current && AUTO_RETRY_ON_RECONNECT.has(kind)) onRetryRef.current();
  });

  const handlePrimaryAction = () => {
    switch (content.primaryAction) {
      case 'retry':
        onRetry?.();
        return;
      case 'sign-in':
        void signOut();
        return;
      case 'go-home':
        router.replace('/(tabs)');
        return;
      case 'go-back':
        if (router.canGoBack()) router.back();
        else router.replace('/(tabs)');
        return;
    }
  };

  const showButton = content.primaryAction !== 'retry' || !!onRetry;
  const iconColor = content.tone === 'danger' ? colors.danger : colors.brand.primary;
  const iconBg = content.tone === 'danger' ? 'bg-danger-bg' : 'bg-brand-tint';

  const body = (
    <View className={cn('items-center gap-3 px-8', variant === 'full' ? 'py-16' : 'py-10', className)}>
      <View
        className={cn('items-center justify-center rounded-full', iconBg, variant === 'full' ? 'h-16 w-16' : 'h-12 w-12')}
      >
        <Icon size={variant === 'full' ? 28 : 22} color={iconColor} strokeWidth={2} />
      </View>
      <Heading level={variant === 'full' ? 'h2' : 'h3'} className="text-center">
        {t(content.titleKey)}
      </Heading>
      <Body muted className="text-center">
        {description ?? t(content.descriptionKey)}
      </Body>
      {showButton ? (
        <Button
          label={retrying ? t('error.retrying') : t(content.primaryLabelKey)}
          variant={content.tone === 'danger' ? 'danger' : 'secondary'}
          loading={retrying}
          onPress={handlePrimaryAction}
          className="mt-2"
        />
      ) : null}
    </View>
  );

  if (variant === 'inline') {
    return <View className="items-center rounded-card border border-card-border bg-card-bg">{body}</View>;
  }

  return (
    <SafeAreaView className="flex-1 bg-neutral-bg">
      <View className="flex-1 items-center justify-center">{body}</View>
    </SafeAreaView>
  );
}
