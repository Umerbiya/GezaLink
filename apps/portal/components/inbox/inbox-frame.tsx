'use client';

import { usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

/**
 * The inbox's two panes (S5.6). From `lg` up the list and the open thread sit side by side; below it they stack as two screens: the list
 * at `/inbox`, the thread at `/inbox/<id>` (its back button returns). One layout wraps both routes, so the list is not remounted while
 * the reader moves between threads.
 */
export function InboxFrame({ list, children }: { list: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname();
  const inThread = pathname.startsWith('/inbox/') && pathname.length > '/inbox/'.length;
  return (
    <div className="grid h-[calc(100dvh-11rem)] min-h-[28rem] overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)]">
      <div className={cn('min-h-0 border-border lg:border-e', inThread ? 'hidden lg:block' : 'block')}>{list}</div>
      <div className={cn('min-h-0 min-w-0', inThread ? 'block' : 'hidden lg:block')}>{children}</div>
    </div>
  );
}
