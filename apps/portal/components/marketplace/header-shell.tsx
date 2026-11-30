'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * The sticky, frosted `<header>` element. Always translucent-blurred so text stays legible on every
 * page; gains a border and shadow once the page scrolls. It is the only part of the header that needs
 * scroll state, so everything inside it (passed as `children`) stays server-rendered.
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
        'sticky top-0 z-(--z-header) backdrop-blur-xl transition-[background-color,border-color,box-shadow] duration-300',
        scrolled ? 'border-b border-border bg-background/85 shadow-sm' : 'border-b border-transparent bg-background/60',
      )}
    >
      {children}
    </header>
  );
}
