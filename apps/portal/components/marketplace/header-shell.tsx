'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * The sticky `<header>` element: a solid bar with a permanent hairline, gaining a soft shadow once the
 * page scrolls. It is the only part of the header that needs scroll state, so everything inside it
 * (passed as `children`) stays server-rendered.
 */
export function HeaderShell({ children }: { children: React.ReactNode }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={cn(
        'sticky top-0 z-(--z-header) border-b border-border bg-background/95 backdrop-blur-md transition-shadow duration-300',
        scrolled && 'shadow-sm',
      )}
    >
      {children}
    </header>
  );
}
