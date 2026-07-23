'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { shouldBypassOptimizer } from '@/lib/image-opt';

/**
 * Slow Ken-Burns cross-fade through a set of property photos — the hero's
 * ambient signature. Cycling pauses under prefers-reduced-motion (shows the
 * first frame, still) via the `.kenburns-layer` CSS override.
 */
export function HeroCarousel({ images }: { images: { src: string; alt: string }[] }) {
  const [active, setActive] = useState(0);
  const reduced = useRef(false);

  useEffect(() => {
    reduced.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced.current || images.length < 2) return;
    const id = setInterval(() => setActive((a) => (a + 1) % images.length), 5500);
    return () => clearInterval(id);
  }, [images.length]);

  return (
    <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
      {images.map((img, i) => (
        <div
          key={img.src}
          className={cn(
            'absolute inset-0 transition-opacity duration-[1400ms] ease-out',
            i === active ? 'opacity-100' : 'opacity-0',
          )}
        >
          <div
            className="kenburns-layer absolute inset-0"
            style={i === active ? { animation: 'kenburns 6.5s ease-out forwards' } : undefined}
          >
            <Image
              src={img.src}
              alt={img.alt}
              fill
              sizes="(max-width: 1024px) 100vw, 55vw"
              className="object-cover"
              priority={i === 0}
              unoptimized={shouldBypassOptimizer(img.src)}
            />
          </div>
        </div>
      ))}
      {/* Legibility scrim over the imagery */}
      <div className="absolute inset-0 bg-gradient-to-tr from-[#0a1f18]/55 via-[#0a1f18]/15 to-transparent" />
    </div>
  );
}
