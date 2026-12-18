'use client';

import { useEffect, useRef, useState } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface SectionNavItem {
  id: string;
  label: string;
}

/**
 * In-page anchors for the long detail page (audit A-04). Sticks under the site header from `md`;
 * below that the page is short enough to scroll and the mobile action bar takes the space.
 * The current section is tracked with an IntersectionObserver band just under the sticky chrome.
 * Plain `<a href="#…">` links: they work without JavaScript, and the sections carry `scroll-mt`.
 */
export function ListingSectionNav({ items, label }: { items: SectionNavItem[]; label: string }) {
  const [active, setActive] = useState(items[0]?.id);
  const visible = useRef(new Set<string>());

  useEffect(() => {
    const seen = visible.current;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) seen.add(e.target.id);
          else seen.delete(e.target.id);
        }
        // Several sections can be in the band at once: the first one in page order wins.
        const first = items.find((i) => seen.has(i.id));
        if (first) setActive(first.id);
      },
      // Top: below the site header (64) and this bar (~56). Bottom: only the upper 40 % counts.
      { rootMargin: '-128px 0px -60% 0px' },
    );
    for (const { id } of items) {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    }
    return () => {
      io.disconnect();
      seen.clear();
    };
  }, [items]);

  if (items.length < 2) return null;

  return (
    <nav
      aria-label={label}
      className="sticky top-(--header-h) z-(--z-bar) -mx-4 hidden border-b border-border bg-background/90 px-4 py-2 backdrop-blur md:block sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"
    >
      <ul className="flex gap-1 overflow-x-auto">
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              aria-current={active === item.id ? 'true' : undefined}
              className={cn(
                buttonVariants({ variant: active === item.id ? 'secondary' : 'ghost', size: 'md', shape: 'pill' }),
                'font-semibold',
              )}
            >
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
