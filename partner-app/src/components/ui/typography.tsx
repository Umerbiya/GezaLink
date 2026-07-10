import React from 'react';
import { Text, type TextProps } from 'react-native';

import { cn } from '@/lib/cn';

export function Heading({
  level = 'h2',
  className,
  ...props
}: TextProps & { level?: 'h1' | 'h2' | 'h3' }) {
  const size = level === 'h1' ? 'text-[26px]' : level === 'h2' ? 'text-[20px]' : 'text-[16px]';
  return <Text className={cn('font-bold tracking-tight text-ink', size, className)} {...props} />;
}

export function Body({
  muted,
  className,
  ...props
}: TextProps & { muted?: boolean }) {
  return (
    <Text
      className={cn('text-[14px] leading-5', muted ? 'text-ink-secondary' : 'text-ink', className)}
      {...props}
    />
  );
}

export function Caption({ className, ...props }: TextProps) {
  return <Text className={cn('text-[12px] leading-4 text-ink-muted', className)} {...props} />;
}
