'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { cn } from '@/lib/utils';

/** How long a hint stays put, and how long it takes to fade out. One cycle is about 3.6 s. */
const HOLD_MS = 3200;
const FADE_MS = 400;

/**
 * The search box's rotating example ("Find apartments for rent in Bole…"), drawn over an empty input
 * in place of its placeholder. It is decoration only:
 *
 * - `aria-hidden` and `pointer-events-none`: the input keeps its own static `placeholder` and
 *   `aria-label`, so assistive technology hears one stable hint, never a changing one, and every
 *   click lands on the input.
 * - Its state lives here, so a rotation re-renders this span only, never the input (caret, IME
 *   composition and the suggestion list are left alone).
 * - It holds still while `paused` (the input has focus), while the tab is hidden or the box is off
 *   screen, and always under `prefers-reduced-motion`.
 *
 * Each hint has a `full` and a `short` form ("Find apartments for rent in Bole…" / "Apartments in
 * Bole…"): a container query on the box's own width picks one, so a phone gets the short form
 * whole instead of a full one cut off before the place name. A hint may mark its place name as
 * `<em>Bole</em>`; that part is set in the brand colour.
 *
 * The parent unmounts it once the user types, which ends the rotation for good.
 */
export interface SearchHint {
  full: string;
  short: string;
}

export function RotatingHint({ hints, paused, className }: { hints: readonly SearchHint[]; paused: boolean; className?: string }) {
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [seen, setSeen] = useState(hints);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const tabVisible = useTabVisible();
  const [onScreen, setOnScreen] = useState(true);
  const [node, setNode] = useState<HTMLSpanElement | null>(null);

  // A new set (the Buy / Rent tab changed) starts again from its first hint.
  if (seen !== hints) {
    setSeen(hints);
    setIndex(0);
    setLeaving(false);
  }

  useEffect(() => {
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    io.observe(node);
    return () => io.disconnect();
  }, [node]);

  const running = !paused && !reducedMotion && tabVisible && onScreen && hints.length > 1;

  useEffect(() => {
    // A fade that has started always finishes, even if the box was focused meanwhile, so a paused
    // hint is never left half transparent.
    if (leaving) {
      const t = window.setTimeout(() => {
        setIndex((i) => (i + 1) % hints.length);
        setLeaving(false);
      }, FADE_MS);
      return () => window.clearTimeout(t);
    }
    if (!running) return;
    const t = window.setTimeout(() => setLeaving(true), HOLD_MS);
    return () => window.clearTimeout(t);
  }, [leaving, running, index, hints.length]);

  const hint = hints[index % hints.length] ?? { full: '', short: '' };

  return (
    <span
      ref={setNode}
      aria-hidden
      className={cn('@container pointer-events-none absolute inset-0 flex select-none items-center overflow-hidden', className)}
    >
      <span
        // A new key per hint replays the entrance; the exit is the transition on `leaving`.
        key={`${index}:${hint.full}`}
        className={cn(
          'block min-w-0 truncate transition-[opacity,translate] ease-out motion-reduce:transition-none',
          'animate-in fade-in slide-in-from-bottom-1 duration-500 motion-reduce:animate-none',
          paused && 'opacity-70',
          leaving && '-translate-y-1 opacity-0',
        )}
        style={{ transitionDuration: `${FADE_MS}ms` }}
      >
        {/* 20rem holds the longest full hint, in either language, at the input's own text size. */}
        <span className="@xs:hidden">{renderHint(hint.short)}</span>
        <span className="hidden @xs:inline">{renderHint(hint.full)}</span>
      </span>
    </span>
  );
}

/** `Find apartments in <em>Bole</em>…` → the place name in the brand colour. No other markup is read. */
function renderHint(text: string) {
  return text.split(/<em>(.*?)<\/em>/).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="font-medium text-brand-text">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

function useTabVisible(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      document.addEventListener('visibilitychange', onChange);
      return () => document.removeEventListener('visibilitychange', onChange);
    },
    () => document.visibilityState === 'visible',
    () => true,
  );
}
