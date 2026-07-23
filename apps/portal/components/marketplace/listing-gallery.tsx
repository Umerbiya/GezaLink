'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X, Images, ImageOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { shouldBypassOptimizer } from '@/lib/image-opt';

/**
 * Listing gallery: hero + scrollable thumbnail strip, and a fullscreen lightbox
 * with arrow / keyboard / swipe navigation and a photo counter. Degrades
 * gracefully for 0–1 photos.
 */
export function ListingGallery({ images, alt }: { images: string[]; alt: string }) {
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const total = images.length;

  const go = useCallback(
    (dir: number) => setActive((i) => (i + dir + total) % total),
    [total],
  );

  // Keyboard nav + scroll-lock while the lightbox is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, go]);

  // Swipe support.
  const touchX = useRef<number | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    touchX.current = e.touches[0].clientX;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchX.current == null) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
    touchX.current = null;
  };

  if (total === 0) {
    return (
      <div className="grid aspect-[16/10] w-full place-items-center rounded-2xl bg-muted text-muted-foreground">
        <div className="text-center">
          <ImageOff className="mx-auto size-10" />
          <p className="mt-2 text-sm">No photos yet</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Hero */}
      <div className="group relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-muted">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open photo gallery"
          className="absolute inset-0 size-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Image
            src={images[active]}
            alt={`${alt} — photo ${active + 1} of ${total}`}
            fill
            sizes="(max-width: 1024px) 100vw, 66vw"
            className="object-cover"
            priority
            unoptimized={shouldBypassOptimizer(images[active])}
          />
        </button>

        <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
          {active + 1}/{total} photos
        </span>

        <button
          type="button"
          onClick={() => setOpen(true)}
          className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-background/90 px-3 py-1.5 text-xs font-semibold text-foreground shadow-sm backdrop-blur transition hover:bg-background"
        >
          <Images className="size-4" /> View all photos
        </button>

        {total > 1 && (
          <>
            <GalleryArrow side="left" label="Previous photo" onClick={() => go(-1)} />
            <GalleryArrow side="right" label="Next photo" onClick={() => go(1)} />
          </>
        )}
      </div>

      {/* Thumbnail strip */}
      {total > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Photo thumbnails">
          {images.map((src, i) => (
            <button
              key={`${src}-${i}`}
              type="button"
              role="tab"
              aria-selected={i === active}
              aria-label={`View photo ${i + 1}`}
              onClick={() => setActive(i)}
              className={cn(
                'relative h-16 w-24 shrink-0 overflow-hidden rounded-lg ring-offset-2 ring-offset-background transition',
                i === active ? 'ring-2 ring-primary' : 'opacity-60 hover:opacity-100',
              )}
            >
              <Image src={src} alt="" fill sizes="96px" className="object-cover" unoptimized={shouldBypassOptimizer(src)} />
            </button>
          ))}
        </div>
      )}

      {/* Lightbox */}
      {open && (
        <div
          className="fixed inset-0 z-[100] flex flex-col bg-black/95"
          role="dialog"
          aria-modal="true"
          aria-label="Photo gallery"
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <div className="flex items-center justify-between px-4 py-3 text-white">
            <span className="text-sm font-medium tabular-nums">
              {active + 1} / {total}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close gallery"
              className="grid size-10 place-items-center rounded-full transition hover:bg-white/10"
            >
              <X className="size-6" />
            </button>
          </div>

          <div className="relative min-h-0 flex-1">
            <Image
              src={images[active]}
              alt={`${alt} — photo ${active + 1} of ${total}`}
              fill
              sizes="100vw"
              className="object-contain"
              unoptimized={shouldBypassOptimizer(images[active])}
            />
            {total > 1 && (
              <>
                <GalleryArrow side="left" label="Previous photo" onClick={() => go(-1)} inLightbox />
                <GalleryArrow side="right" label="Next photo" onClick={() => go(1)} inLightbox />
              </>
            )}
          </div>

          {total > 1 && (
            <div className="flex gap-2 overflow-x-auto p-4">
              {images.map((src, i) => (
                <button
                  key={`lb-${src}-${i}`}
                  type="button"
                  onClick={() => setActive(i)}
                  aria-label={`View photo ${i + 1}`}
                  className={cn(
                    'relative h-14 w-20 shrink-0 overflow-hidden rounded ring-offset-1 ring-offset-black transition',
                    i === active ? 'ring-2 ring-white' : 'opacity-50 hover:opacity-100',
                  )}
                >
                  <Image src={src} alt="" fill sizes="80px" className="object-cover" unoptimized={shouldBypassOptimizer(src)} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GalleryArrow({
  side,
  label,
  onClick,
  inLightbox = false,
}: {
  side: 'left' | 'right';
  label: string;
  onClick: () => void;
  inLightbox?: boolean;
}) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        'absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full transition',
        side === 'left' ? 'left-3' : 'right-3',
        inLightbox
          ? 'text-white hover:bg-white/10'
          : 'bg-background/90 text-foreground opacity-0 shadow-sm backdrop-blur hover:bg-background group-hover:opacity-100 focus-visible:opacity-100',
      )}
    >
      <Icon className="size-5" />
    </button>
  );
}
