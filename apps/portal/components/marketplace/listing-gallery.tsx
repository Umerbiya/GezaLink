'use client';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X, Images, ImageOff, Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { shouldBypassOptimizer } from '@/lib/image-opt';

type Slide =
  | { kind: 'image'; src: string }
  | { kind: 'video'; src: string; poster: string | null };

/**
 * Listing gallery: hero + scrollable thumbnail strip, and a fullscreen lightbox
 * with arrow / keyboard / swipe navigation and a media counter. Degrades
 * gracefully for 0–1 items.
 *
 * When the listing has a video (owner/broker upload) it is always the first
 * slide. The `<video>` uses `preload="none"` so nothing is fetched until the
 * viewer presses play — the first photo doubles as the poster.
 */
export function ListingGallery({
  images,
  alt,
  video,
}: {
  images: string[];
  alt: string;
  video?: string | null;
}) {
  const slides = useMemo<Slide[]>(() => {
    const items: Slide[] = video ? [{ kind: 'video', src: video, poster: images[0] ?? null }] : [];
    return items.concat(images.map((src) => ({ kind: 'image' as const, src })));
  }, [video, images]);

  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const total = slides.length;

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

  const current = slides[active];
  const counterLabel = video ? `${active + 1}/${total}` : `${active + 1}/${total} photos`;

  return (
    <div className="space-y-3">
      {/* Hero */}
      <div className="group relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-muted">
        {current.kind === 'video' ? (
          <video
            key={current.src}
            controls
            preload="none"
            playsInline
            poster={current.poster ?? undefined}
            className="absolute inset-0 size-full bg-black object-contain"
          >
            <source src={current.src} />
          </video>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open photo gallery"
            className="absolute inset-0 size-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Image
              src={current.src}
              alt={`${alt} — photo ${active + 1} of ${total}`}
              fill
              sizes="(max-width: 1024px) 100vw, 66vw"
              className="object-cover"
              priority
              unoptimized={shouldBypassOptimizer(current.src)}
            />
          </button>
        )}

        <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
          {counterLabel}
        </span>

        {current.kind === 'image' && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-background/90 px-3 py-1.5 text-xs font-semibold text-foreground shadow-sm backdrop-blur transition hover:bg-background"
          >
            <Images className="size-4" /> View all photos
          </button>
        )}

        {total > 1 && (
          <>
            <GalleryArrow side="left" label="Previous item" onClick={() => go(-1)} />
            <GalleryArrow side="right" label="Next item" onClick={() => go(1)} />
          </>
        )}
      </div>

      {/* Thumbnail strip */}
      {total > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Media thumbnails">
          {slides.map((slide, i) => (
            <button
              key={`${slide.src}-${i}`}
              type="button"
              role="tab"
              aria-selected={i === active}
              aria-label={slide.kind === 'video' ? 'View video' : `View photo ${i + 1}`}
              onClick={() => setActive(i)}
              className={cn(
                'relative h-16 w-24 shrink-0 overflow-hidden rounded-lg ring-offset-2 ring-offset-background transition',
                i === active ? 'ring-2 ring-primary' : 'opacity-60 hover:opacity-100',
              )}
            >
              {slide.kind === 'video' ? (
                <VideoThumb poster={slide.poster} />
              ) : (
                <Image
                  src={slide.src}
                  alt=""
                  fill
                  sizes="96px"
                  className="object-cover"
                  unoptimized={shouldBypassOptimizer(slide.src)}
                />
              )}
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
          aria-label="Media gallery"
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
            {current.kind === 'video' ? (
              <video
                key={`lb-${current.src}`}
                controls
                autoPlay
                playsInline
                poster={current.poster ?? undefined}
                className="absolute inset-0 size-full object-contain"
              >
                <source src={current.src} />
              </video>
            ) : (
              <Image
                src={current.src}
                alt={`${alt} — photo ${active + 1} of ${total}`}
                fill
                sizes="100vw"
                className="object-contain"
                unoptimized={shouldBypassOptimizer(current.src)}
              />
            )}
            {total > 1 && (
              <>
                <GalleryArrow side="left" label="Previous item" onClick={() => go(-1)} inLightbox />
                <GalleryArrow side="right" label="Next item" onClick={() => go(1)} inLightbox />
              </>
            )}
          </div>

          {total > 1 && (
            <div className="flex gap-2 overflow-x-auto p-4">
              {slides.map((slide, i) => (
                <button
                  key={`lb-${slide.src}-${i}`}
                  type="button"
                  onClick={() => setActive(i)}
                  aria-label={slide.kind === 'video' ? 'View video' : `View photo ${i + 1}`}
                  className={cn(
                    'relative h-14 w-20 shrink-0 overflow-hidden rounded ring-offset-1 ring-offset-black transition',
                    i === active ? 'ring-2 ring-white' : 'opacity-50 hover:opacity-100',
                  )}
                >
                  {slide.kind === 'video' ? (
                    <VideoThumb poster={slide.poster} />
                  ) : (
                    <Image
                      src={slide.src}
                      alt=""
                      fill
                      sizes="80px"
                      className="object-cover"
                      unoptimized={shouldBypassOptimizer(slide.src)}
                    />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Video thumbnail: the poster photo (if any) dimmed behind a play badge. */
function VideoThumb({ poster }: { poster: string | null }) {
  return (
    <span className="absolute inset-0 grid place-items-center bg-black">
      {poster && (
        <Image
          src={poster}
          alt=""
          fill
          sizes="96px"
          className="object-cover opacity-60"
          unoptimized={shouldBypassOptimizer(poster)}
        />
      )}
      <span className="relative grid size-7 place-items-center rounded-full bg-white/85 text-black">
        <Play className="size-3.5 translate-x-px fill-current" />
      </span>
    </span>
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
