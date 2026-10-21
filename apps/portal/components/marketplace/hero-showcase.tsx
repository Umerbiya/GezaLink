'use client';

import Image from 'next/image';
import { useEffect, useRef } from 'react';
import { ShieldCheck, MapPin } from 'lucide-react';
import { cn } from '@/lib/utils';
import { shouldBypassOptimizer } from '@/lib/image-opt';

export interface HeroShowcaseImage {
  src: string;
  alt: string;
  /** Pre-formatted price string (e.g. "ETB 45K / mo") for the floating chip. */
  price?: string;
  /** Short location line (e.g. "Bole, Addis Ababa") for the floating chip. */
  location?: string;
}

/**
 * The hero's right-side visual: a restrained, multi-depth parallax of real
 * featured-listing photos (base card + two floating chips) that drift toward the
 * pointer via a single lerp'd rAF loop — no WebGL, no animation library.
 *
 * Falls back to a static branded gradient panel when no images are supplied
 * (empty inventory). Honors prefers-reduced-motion (renders the resting frame,
 * no loop) and skips pointer parallax on touch devices.
 */
export function HeroShowcase({
  images,
  verifiedLabel,
}: {
  images: HeroShowcaseImage[];
  /** Translated text for the floating trust chip. */
  verifiedLabel: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  // One ref per depth layer; each moves at a different multiplier.
  const layerRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (reduced || isTouch) return;

    // Depth multipliers (px of travel at the pointer extremes) — base moves least.
    const depths = [8, -22, 26];
    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };
    let rafId = 0;

    const onMove = (e: MouseEvent) => {
      const r = root.getBoundingClientRect();
      target.x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      target.y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    };

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      current.x += (target.x - current.x) * 0.06;
      current.y += (target.y - current.y) * 0.06;
      layerRefs.current.forEach((el, i) => {
        if (!el) return;
        const d = depths[i] ?? 0;
        el.style.transform = `translate3d(${current.x * d}px, ${current.y * d}px, 0)`;
      });
    };

    window.addEventListener('mousemove', onMove);
    rafId = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('mousemove', onMove);
      cancelAnimationFrame(rafId);
    };
  }, []);

  // Fallback: no featured photos → branded gradient so the hero never looks broken.
  if (images.length === 0) {
    return (
      <div
        aria-hidden="true"
        className="relative h-full min-h-[320px] w-full overflow-hidden rounded-3xl bg-gradient-to-br from-brand-dark via-brand to-brand/70"
      >
        <div className="absolute inset-0 grid place-items-center text-primary-foreground/40">
          <MapPin className="size-16" />
        </div>
      </div>
    );
  }

  const base = images[0];
  const secondary = images[1];

  return (
    <div ref={rootRef} className="relative h-full min-h-[340px] w-full" aria-hidden="true">
      {/* Base apartment photo — largest, moves least (idle Ken-Burns zoom). */}
      <div
        ref={(el) => { layerRefs.current[0] = el; }}
        className="absolute inset-0 will-change-transform"
      >
        <div className="relative h-full w-full overflow-hidden rounded-3xl shadow-2xl shadow-brand/20 ring-1 ring-black/5">
          <div
            className="kenburns-layer absolute inset-0"
            style={{ animation: 'kenburns 14s ease-out infinite alternate' }}
          >
            <Image
              src={base.src}
              alt={base.alt}
              fill
              sizes="(max-width: 1024px) 100vw, 45vw"
              className="object-cover"
              priority
              unoptimized={shouldBypassOptimizer(base.src)}
            />
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-transparent" />
        </div>
      </div>

      {/* Floating chip 1 (foreground): "Verified" trust marker. */}
      <div
        ref={(el) => { layerRefs.current[1] = el; }}
        className="absolute -left-4 top-8 will-change-transform sm:-left-6"
      >
        <div className="flex items-center gap-2 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-xl backdrop-blur">
          <span className="grid size-9 place-items-center rounded-xl bg-brand-light text-brand">
            <ShieldCheck className="size-5" />
          </span>
          <span className="text-sm font-semibold text-card-foreground">{verifiedLabel}</span>
        </div>
      </div>

      {/* Floating chip 2 (background): mini price/preview from the 2nd listing. */}
      {secondary && (
        <div
          ref={(el) => { layerRefs.current[2] = el; }}
          className="absolute -bottom-5 right-2 will-change-transform sm:right-4"
        >
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/95 p-2.5 pr-4 shadow-xl backdrop-blur">
            <div className="relative size-12 shrink-0 overflow-hidden rounded-xl">
              <Image
                src={secondary.src}
                alt={secondary.alt}
                fill
                sizes="48px"
                className="object-cover"
                unoptimized={shouldBypassOptimizer(secondary.src)}
              />
            </div>
            <div className="min-w-0">
              {secondary.price && (
                <p className="text-sm font-bold tracking-tight text-foreground">{secondary.price}</p>
              )}
              {secondary.location && (
                <p className={cn('flex items-center gap-1 text-xs text-muted-foreground')}>
                  <MapPin className="size-3" /> <span className="truncate">{secondary.location}</span>
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
