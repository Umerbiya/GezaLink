import { Text, type TextProps } from 'react-native';

import { cn } from '@/lib/cn';

export type HeadingLevel = 'h1' | 'h2' | 'h3';

const headingStyles: Record<HeadingLevel, string> = {
  h1: 'text-[28px] leading-[36px] font-bold tracking-tight',
  h2: 'text-[22px] leading-[30px] font-bold tracking-tight',
  h3: 'text-[17px] leading-[24px] font-semibold',
};

export interface HeadingProps extends TextProps {
  level?: HeadingLevel;
  className?: string;
}

/** Display / section heading with a strict type scale. Respects system text scaling. */
export function Heading({ level = 'h1', className, ...rest }: HeadingProps) {
  return <Text className={cn('text-ink', headingStyles[level], className)} {...rest} />;
}

export interface BodyProps extends TextProps {
  /** Renders in the secondary ink tone for supporting copy. */
  muted?: boolean;
  className?: string;
}

/** Default reading text with generous line height. */
export function Body({ muted = false, className, ...rest }: BodyProps) {
  return (
    <Text
      className={cn('text-[15px] leading-[22px]', muted ? 'text-ink-secondary' : 'text-ink', className)}
      {...rest}
    />
  );
}

export interface CaptionProps extends TextProps {
  className?: string;
}

/** Small metadata / label text. */
export function Caption({ className, ...rest }: CaptionProps) {
  return <Text className={cn('text-[12px] leading-[16px] text-ink-muted', className)} {...rest} />;
}
