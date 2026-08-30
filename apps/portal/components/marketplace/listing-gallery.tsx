'use client';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, X, Images, ImageOff, Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { shouldBypassOptimizer } from '@/lib/image-opt';

type Slide =
  | { kind: 'image'; src: string }
  | { kind: 'video'; src: string; poster: string | null };

/**
 * Map a video URL's extension to a MIME type so the `<source>` carries an
 * explicit `type`. R2/CDN objects occasionally serve a generic content-type,
 * and a typeless `<source>` makes some browsers refuse to play — declaring the
 * type up front lets them attempt playback regardless. Returns `undefined` for
 * unknown extensions so the attribute is simply omitted.
 */
function videoMimeType(url: string): string | undefined {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.webm')) return 'video/webm';
  if (path.endsWith('.ogv') || path.endsWith('.ogg')) return 'video/ogg';
  if (path.endsWith('.mov')) return 'video/quicktime';
  if (path.endsWith('.m4v') || path.endsWith('.mp4')) return 'video/mp4';
  return undefined;
}

/**
 * Append a media-fragment timestamp (`#t=0.1`) so the browser seeks a fraction
 * of a second in and paints that frame as a still — a real cover image derived
 * from the video itself, for listings that have a video but no photos. Without
 * this (and without a `poster`) browsers show a black void until playback.
 * Left untouched if the URL already carries a fragment.
 */
function videoFrameSrc(url: string): string {
  return url.includes('#') ? url : `${url}#t=0.1`;
}

/**
 * Airbnb-style mosaic layout picked by media count. The hero tile spans a 2×2
 * block; the rest fill a right-hand grid. Everything below `md` uses a swipeable
 * single-slide carousel instead (see `ListingGallery`).
 */
function mosaicLayout(n: number): { container: string; tiles: { i: number; span: string }[] } {
  if (n === 1) {
    return { container: 'grid grid-cols-1 aspect-[16/9]', tiles: [{ i: 0, span: '' }] };
  }
  if (n === 2) {
    return { container: 'grid grid-cols-2 gap-2 aspect-[2/1]', tiles: [{ i: 0, span: '' }, { i: 1, span: '' }] };
  }
  if (n === 3) {
    return {
      container: 'grid grid-cols-3 grid-rows-2 gap-2 aspect-[3/2]',
      tiles: [{ i: 0, span: 'col-span-2 row-span-2' }, { i: 1, span: '' }, { i: 2, span: '' }],
    };
  }
  if (n === 4) {
    return {
      container: 'grid grid-cols-2 grid-rows-2 gap-2 aspect-[3/2]',
      tiles: [0, 1, 2, 3].map((i) => ({ i, span: '' })),
    };
  }
  // n >= 5 — the classic hero + 2×2 mosaic.
  return {
    container: 'grid grid-cols-4 grid-rows-2 gap-2 aspect-[3/2]',
    tiles: [
      { i: 0, span: 'col-span-2 row-span-2' },
      { i: 1, span: '' },
      { i: 2, span: '' },
      { i: 3, span: '' },
      { i: 4, span: '' },
    ],
  };
}

/**
 * Listing gallery — an Airbnb-grade photo viewer.
 *
 * - **Desktop (`md`+):** a mosaic grid (hero + 2×2) with a floating "Show all
 *   photos" button; every tile opens a fullscreen lightbox.
 * - **Mobile:** a swipeable single-slide carousel with a counter and dots.
 * - **Lightbox:** arrow / keyboard / swipe navigation, a media counter and a
 *   thumbnail rail.
 *
 * When the listing has a video (owner/broker upload) it is always the first
 * slide. On desktop the video tile shows the poster + a play badge and opens the
 * lightbox (which autoplays); on mobile it plays inline (tap-to-play). The first
 * photo doubles as the poster — with a video but no photos we fall back to
 * `preload="metadata"` so the frame shows instead of a black void.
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
  const t = useTranslations('common');
  const slides = useMemo<Slide[]>(() => {
    const items: Slide[] = video ? [{ kind: 'video', src: video, poster: images[0] ?? null }] : [];
    return items.concat(images.map((src) => ({ kind: 'image' as const, src })));
  }, [video, images]);

  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [heroPlaying, setHeroPlaying] = useState(false);
  const heroVideoRef = useRef<HTMLVideoElement>(null);
  const total = slides.length;

  const openAt = useCallback((i: number) => {
    setActive(i);
    setOpen(true);
  }, []);

  // Re-arm the mobile tap-to-play overlay whenever the slide changes (the keyed
  // <video> remounts and resets, so the overlay must reappear).
  useEffect(() => setHeroPlaying(false), [active]);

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

  // Swipe support (mobile carousel + lightbox).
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
          <p className="mt-2 text-sm">{t('noPhotos')}</p>
        </div>
      </div>
    );
  }

  const current = slides[active];
  const counterLabel = video ? `${active + 1}/${total}` : `${active + 1}/${total} photos`;
  const layout = mosaicLayout(total);

  return (
    <>
      {/* ── Mobile: swipeable carousel ────────────────────────────────── */}
      <div className="md:hidden">
        <div
          className="group relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-muted"
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          {current.kind === 'video' ? (
            <>
              <video
                key={current.src}
                ref={heroVideoRef}
                controls
                preload="metadata"
                playsInline
                poster={current.poster ?? undefined}
                onPlay={() => setHeroPlaying(true)}
                className="absolute inset-0 size-full bg-black object-contain"
              >
                <source
                  src={current.poster ? current.src : videoFrameSrc(current.src)}
                  type={videoMimeType(current.src)}
                />
              </video>
              {!heroPlaying && (
                <button
                  type="button"
                  onClick={() => void heroVideoRef.current?.play()}
                  aria-label={t('playVideo')}
                  className="absolute inset-0 grid place-items-center bg-black/20 transition active:bg-black/30"
                >
                  <span className="grid size-16 place-items-center rounded-full bg-white/90 text-black shadow-lg">
                    <Play className="size-7 translate-x-0.5 fill-current" />
                  </span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => openAt(active)}
              aria-label={t('openGallery')}
              className="absolute inset-0 size-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Image
                src={current.src}
                alt={`${alt} — photo ${active + 1} of ${total}`}
                fill
                sizes="100vw"
                className="object-cover"
                priority
                unoptimized={shouldBypassOptimizer(current.src)}
              />
            </button>
          )}

          <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
            {counterLabel}
          </span>

          {total > 1 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
              {slides.map((_, i) => (
                <span
                  key={i}
                  className={cn(
                    'h-1.5 rounded-full bg-white transition-all',
                    i === active ? 'w-4' : 'w-1.5 opacity-60',
                  )}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── Desktop: Airbnb mosaic ────────────────────────────────────── */}
      <div className="relative hidden md:block">
        <div className={cn(layout.container, 'overflow-hidden rounded-2xl')}>
          {layout.tiles.map(({ i, span }) => {
            const slide = slides[i];
            const isVideo = slide.kind === 'video';
            return (
              <button
                key={`${slide.src}-${i}`}
                type="button"
                onClick={() => openAt(i)}
                aria-label={isVideo ? t('playVideoTour') : t('viewPhoto', { index: i + 1 })}
                className={cn(
                  'group/tile relative overflow-hidden bg-muted outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  span,
                )}
              >
                <MosaicMedia slide={slide} alt={alt} priority={i === 0} />
                <span className="pointer-events-none absolute inset-0 bg-black/0 transition group-hover/tile:bg-black/10" />
              </button>
            );
          })}
        </div>

        {total > 1 && (
          <button
            type="button"
            onClick={() => openAt(0)}
            className="absolute bottom-4 right-4 inline-flex items-center gap-2 rounded-lg border border-black/10 bg-white/95 px-4 py-2 text-sm font-semibold text-neutral-900 shadow-md backdrop-blur transition hover:scale-[1.02] hover:bg-white"
          >
            <Images className="size-4" /> Show all photos
          </button>
        )}
      </div>

      {/* ── Lightbox ──────────────────────────────────────────────────── */}
      {open && (
        <div
          className="fixed inset-0 z-[100] flex flex-col bg-black/95"
          role="dialog"
          aria-modal="true"
          aria-label={t('mediaGallery')}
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
              aria-label={t('closeGallery')}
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
                muted
                playsInline
                preload="auto"
                poster={current.poster ?? undefined}
                className="absolute inset-0 size-full object-contain"
              >
                <source
                  src={current.poster ? current.src : videoFrameSrc(current.src)}
                  type={videoMimeType(current.src)}
                />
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
                  aria-label={slide.kind === 'video' ? t('viewVideo') : t('viewPhoto', { index: i + 1 })}
                  className={cn(
                    'relative h-14 w-20 shrink-0 overflow-hidden rounded ring-offset-1 ring-offset-black transition',
                    i === active ? 'ring-2 ring-white' : 'opacity-50 hover:opacity-100',
                  )}
                >
                  {slide.kind === 'video' ? (
                    <VideoThumb poster={slide.poster} src={slide.src} />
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
    </>
  );
}

/** A single mosaic tile's media: photo, or a video poster with a play badge. */
function MosaicMedia({ slide, alt, priority }: { slide: Slide; alt: string; priority?: boolean }) {
  if (slide.kind === 'video') {
    return (
      <>
        {slide.poster ? (
          <Image
            src={slide.poster}
            alt={`${alt} — video tour`}
            fill
            sizes="(min-width: 1024px) 50vw, 66vw"
            className="object-cover"
            priority={priority}
            unoptimized={shouldBypassOptimizer(slide.poster)}
          />
        ) : (
          // No photos to use as a cover — paint a still frame from the video itself.
          <video
            src={videoFrameSrc(slide.src)}
            muted
            playsInline
            preload="metadata"
            aria-hidden
            tabIndex={-1}
            className="absolute inset-0 size-full bg-neutral-900 object-cover"
          />
        )}
        <span className="absolute inset-0 grid place-items-center bg-black/20 transition group-hover/tile:bg-black/30">
          <span className="grid size-14 place-items-center rounded-full bg-white/90 text-black shadow-lg">
            <Play className="size-6 translate-x-0.5 fill-current" />
          </span>
        </span>
      </>
    );
  }
  return (
    <Image
      src={slide.src}
      alt={alt}
      fill
      sizes="(min-width: 1024px) 50vw, 66vw"
      className="object-cover"
      priority={priority}
      unoptimized={shouldBypassOptimizer(slide.src)}
    />
  );
}

/** Video thumbnail: a still frame (poster photo, else a frame from the video)
 * dimmed behind a play badge. */
function VideoThumb({ poster, src }: { poster: string | null; src: string }) {
  return (
    <span className="absolute inset-0 grid place-items-center bg-black">
      {poster ? (
        <Image
          src={poster}
          alt=""
          fill
          sizes="96px"
          className="object-cover opacity-60"
          unoptimized={shouldBypassOptimizer(poster)}
        />
      ) : (
        <video
          src={videoFrameSrc(src)}
          muted
          playsInline
          preload="metadata"
          aria-hidden
          tabIndex={-1}
          className="absolute inset-0 size-full object-cover opacity-60"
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
