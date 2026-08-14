import { useEffect, useState } from 'react';
import { Text, type TextProps } from 'react-native';

import { cn } from '@/lib/cn';

/** "2d 4h" / "3h 20m" / "45m" / "<1m" — deliberately terse, no i18n unit words needed. */
function formatRemaining(ms: number): string {
  if (ms <= 0) return '';
  const totalMinutes = Math.floor(ms / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return '<1m';
}

export interface DiscountCountdownProps extends TextProps {
  /** ISO timestamp the discount expires. */
  expiresAt: string;
  className?: string;
}

/**
 * "Ends in 2d 4h" ticking label. Refreshes on a 60s interval — no need for
 * second-level precision, this is an urgency signal, not a timer.
 */
export function DiscountCountdown({ expiresAt, className, ...rest }: DiscountCountdownProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(interval);
  }, []);

  const remainingMs = new Date(expiresAt).getTime() - now;
  if (remainingMs <= 0) return null;

  return (
    <Text className={cn('text-[12px] font-semibold text-danger', className)} {...rest}>
      Ends in {formatRemaining(remainingMs)}
    </Text>
  );
}
