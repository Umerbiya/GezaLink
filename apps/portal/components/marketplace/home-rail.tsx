'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * A horizontally scrolling rail with scroll-snap and prev / next buttons (the home hero's
 * "popular homes"). The cards are server-rendered children; this only owns the scroller.
 * Touch and trackpad scroll natively; the buttons appear only when there is more to reveal in that
 * direction, and the rail is keyboard-reachable through the links inside the cards.
 */
export function HomeRail({
  children,
  previousLabel,
  nextLabel,
}: {
  children: React.ReactNode;
  previousLabel: string;
  nextLabel: string;
}) {
  const scroller = useRef<HTMLUListElement>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const update = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    // Logical scrollLeft is negative in RTL; the sign does not matter for "is there more".
    const pos = Math.abs(el.scrollLeft);
    setCanPrev(pos > 4);
    setCanNext(pos < max - 4);
  }, []);

  useEffect(() => {
    update();
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [update]);

  const scrollBy = (dir: 1 | -1) => {
    const el = scroller.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.8, 240), behavior: reduce ? 'auto' : 'smooth' });
  };

  const arrow =
    'absolute top-[110px] z-10 hidden size-11 -translate-y-1/2 border-border bg-card text-foreground shadow-lg hover:bg-muted md:inline-flex';

  return (
    <div className="relative">
      <ul
        ref={scroller}
        onScroll={update}
        className="-mx-4 flex snap-x snap-mandatory scroll-pl-4 gap-4 overflow-x-auto px-4 pb-6 pt-1 [scrollbar-width:none] sm:-mx-6 sm:scroll-pl-6 sm:px-6 lg:mx-0 lg:scroll-pl-0 lg:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </ul>
      {canPrev && (
        <Button type="button" variant="outline" size="icon" shape="pill" aria-label={previousLabel} onClick={() => scrollBy(-1)} className={`${arrow} -left-5`}>
          <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden />
        </Button>
      )}
      {canNext && (
        <Button type="button" variant="outline" size="icon" shape="pill" aria-label={nextLabel} onClick={() => scrollBy(1)} className={`${arrow} -right-5`}>
          <ChevronRight className="size-5 rtl:rotate-180" aria-hidden />
        </Button>
      )}
    </div>
  );
}
