'use client';

import { useTranslations } from 'next-intl';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/** "2d 4h" / "3h 20m" / "45m" / "<1m" — terse urgency label (mobile parity). */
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

/**
 * "Ends in 2d 4h" ticking discount label (G9) — web mirror of mobile
 * `ui/discount-countdown.tsx`. Refreshes every 60s (urgency signal, not a timer)
 * and renders nothing once expired.
 */
export function DiscountCountdown({ expiresAt, className }: { expiresAt: string; className?: string }) {
  const t = useTranslations('common');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(interval);
  }, []);

  const remainingMs = new Date(expiresAt).getTime() - now;
  if (remainingMs <= 0) return null;

  return (
    <span className={cn('text-xs font-semibold text-[var(--danger)]', className)}>
      {t('endsIn', { remaining: formatRemaining(remainingMs) })}
    </span>
  );
}
