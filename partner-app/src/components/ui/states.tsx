import { Inbox } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, View } from 'react-native';

import { useThemeColors } from '@/providers/theme-provider';
import { Body, Caption, Heading } from './typography';
import { Button } from './button';

export function LoadingScreen() {
  const colors = useThemeColors();
  return (
    <View className="flex-1 items-center justify-center bg-neutral-bg">
      <ActivityIndicator size="large" color={colors.brand.primary} />
    </View>
  );
}

export function EmptyState({
  title,
  message,
  icon,
}: {
  title: string;
  message?: string;
  icon?: React.ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <View className="flex-1 items-center justify-center gap-3 px-10 py-16">
      <View className="h-14 w-14 items-center justify-center rounded-full bg-brand-tint">
        {icon ?? <Inbox size={24} color={colors.brand.primary} strokeWidth={2} />}
      </View>
      <Heading level="h3" className="text-center">
        {title}
      </Heading>
      {message ? <Caption className="text-center">{message}</Caption> : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View className="flex-1 items-center justify-center gap-4 px-10 py-16">
      <Body className="text-center font-semibold text-danger">{message}</Body>
      {onRetry ? <Button label="Try again" variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}
