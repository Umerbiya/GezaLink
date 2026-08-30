'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { shouldBypassOptimizer } from '@/lib/image-opt';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

/**
 * Swipeable image carousel for the listing card (L3). Native horizontal
 * scroll-snap gives touch swiping for free; each slide is a Link so a tap
 * navigates while a drag scrolls (browsers suppress the click after a drag).
 * Dots track position; hover arrows are a desktop affordance only. Falls back
 * to a single static image when there's just one photo.
 */
export function CardImageCarousel({
  images,
  alt,
  href,
  priority = false,
  sizes,
}: {
  images: string[];
  alt: string;
  href: string;
  priority?: boolean;
  sizes: string;
}) {
  const t = useTranslations('card');
  const tCommon = useTranslations('common');
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const total = images.length;

  const onScroll = () => {
    const el = trackRef.current;
    if (!el) return;
    const next = Math.round(el.scrollLeft / el.clientWidth);
    if (next !== index) setIndex(next);
  };

  const scrollTo = (i: number) => {
    const el = trackRef.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(total - 1, i));
    el.scrollTo({ left: clamped * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="group/carousel relative aspect-[4/3] w-full overflow-hidden bg-muted">
      <div
        ref={trackRef}
        onScroll={onScroll}
        className="flex h-full w-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {images.map((src, i) => (
          <Link
            key={`${src}-${i}`}
            href={href}
            aria-label={t('imageOf', { index: i + 1, total })}
            className="relative block h-full w-full shrink-0 snap-center outline-none"
            draggable={false}
          >
            <Image
              src={src}
              alt={i === 0 ? alt : ''}
              fill
              sizes={sizes}
              className="object-cover"
              priority={priority && i === 0}
              unoptimized={shouldBypassOptimizer(src)}
              draggable={false}
            />
          </Link>
        ))}
      </div>

      {/* Desktop hover arrows */}
      {index > 0 && (
        <button
          type="button"
          aria-label={tCommon('previousImage')}
          onClick={() => scrollTo(index - 1)}
          className="absolute left-2 top-1/2 hidden -translate-y-1/2 place-items-center rounded-full bg-background/85 p-1 text-foreground opacity-0 shadow-sm backdrop-blur transition-opacity group-hover/carousel:opacity-100 sm:grid"
        >
          <ChevronLeft className="size-4" />
        </button>
      )}
      {index < total - 1 && (
        <button
          type="button"
          aria-label={tCommon('nextImage')}
          onClick={() => scrollTo(index + 1)}
          className="absolute right-2 top-1/2 hidden -translate-y-1/2 place-items-center rounded-full bg-background/85 p-1 text-foreground opacity-0 shadow-sm backdrop-blur transition-opacity group-hover/carousel:opacity-100 sm:grid"
        >
          <ChevronRight className="size-4" />
        </button>
      )}

      {/* Dots */}
      <div className="pointer-events-none absolute inset-x-0 bottom-2.5 flex items-center justify-center gap-1.5">
        {images.map((_, i) => (
          <span
            key={i}
            className={cn(
              'h-1.5 rounded-full bg-white transition-all',
              i === index ? 'w-4 opacity-95' : 'w-1.5 opacity-60',
            )}
          />
        ))}
      </div>
    </div>
  );
}
