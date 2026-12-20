'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, X, Images, ImageOff, Loader2, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Carousel, CarouselContent, CarouselItem, type CarouselApi } from '@/components/ui/carousel';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { SafeImage } from '@/components/marketplace/safe-image';
import { shouldBypassOptimizer } from '@/lib/image-opt';
import { cn } from '@/lib/utils';
import { chooseVideoPoster, videoFrameSrc, videoMimeType } from '@/lib/video';

type Slide =
  | { kind: 'image'; src: string }
  | { kind: 'video'; src: string; poster: string | null };

/**
 * Mosaic layout by media count. The hero tile spans a 2×2 block; the rest fill a right-hand grid.
 * Every class is written out in full (Tailwind scans for whole strings) and prefixed `md:`: below
 * `md` the gallery is a carousel, and the pre-hydration shell is a single 4:3 tile.
 */
const MOSAIC = {
  1: { container: 'md:grid-cols-1 md:aspect-[16/9]', spans: [''] },
  2: { container: 'md:grid-cols-2 md:aspect-[2/1]', spans: ['', ''] },
  3: { container: 'md:grid-cols-3 md:grid-rows-2 md:aspect-[3/2]', spans: ['md:col-span-2 md:row-span-2', '', ''] },
  4: { container: 'md:grid-cols-2 md:grid-rows-2 md:aspect-[3/2]', spans: ['', '', '', ''] },
  5: { container: 'md:grid-cols-4 md:grid-rows-2 md:aspect-[3/2]', spans: ['md:col-span-2 md:row-span-2', '', '', '', ''] },
} as const;

function mosaicFor(n: number) {
  return MOSAIC[Math.min(Math.max(n, 1), 5) as keyof typeof MOSAIC];
}

/**
 * `sizes` of the first photo, shared by the SSR shell, the desktop hero tile and the first
 * carousel slide, so every variant resolves to the same optimizer URL at a given width and the
 * hero is fetched once. The hero tile is half of the left column on desktop (about 400 px), the
 * whole width of it when there is only one photo.
 */
function heroSizes(total: number): string {
  return total === 1
    ? '(min-width: 1280px) 800px, (min-width: 768px) 66vw, 100vw'
    : '(min-width: 1280px) 400px, (min-width: 768px) 50vw, 100vw';
}

const DESKTOP_QUERY = '(min-width: 768px)';

function subscribeDesktop(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

/** `null` on the server and during hydration, so the first client render matches the server HTML. */
function useIsDesktop(): boolean | null {
  return useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => null,
  );
}

/** Index distance on a ring of `total` slides. */
function ringDistance(a: number, b: number, total: number) {
  const d = Math.abs(a - b);
  return Math.min(d, total - d);
}

/**
 * Listing gallery.
 *
 * - **Server render / before hydration:** one hero tile in the final container, with the only
 *   `priority` image on the page. There is exactly one tree, so the LCP photo is requested once.
 * - **Desktop (`md`+):** the same container fills in as a mosaic (hero + up to four tiles) with a
 *   "Show all photos" button; every tile opens the lightbox.
 * - **Mobile:** a swipeable carousel (Embla) with a counter. Slides mount as they come into reach.
 * - **Lightbox:** a full-screen `Dialog` (focus trap, Esc, focus restored to the tile that opened
 *   it) holding a looping carousel, arrow-key navigation and a thumbnail rail.
 *
 * A listing's video, when it has one, is always the first slide. It plays inline on mobile
 * (tap-to-play), and autoplays muted in the lightbox. With a video but no photos, a frame from the
 * video itself is the cover.
 */
export function ListingGallery({
  images,
  alt,
  video,
  videoPoster,
}: {
  images: string[];
  alt: string;
  video?: string | null;
  /** The still the app uploaded beside the video. Falls back to the first photo when it is missing or fails to load. */
  videoPoster?: string | null;
}) {
  const t = useTranslations('common');
  const isDesktop = useIsDesktop();
  const poster = useVideoPoster(video ? videoPoster : null, images[0] ?? null);
  const slides = useMemo<Slide[]>(() => {
    const items: Slide[] = video ? [{ kind: 'video', src: video, poster }] : [];
    return items.concat(images.map((src) => ({ kind: 'image' as const, src })));
  }, [video, poster, images]);

  const [lightbox, setLightbox] = useState<{ open: boolean; index: number }>({ open: false, index: 0 });
  const openAt = useCallback((index: number) => setLightbox({ open: true, index }), []);
  const total = slides.length;

  if (total === 0) {
    return (
      <div className="grid aspect-[4/3] w-full place-items-center rounded-2xl bg-muted text-muted-foreground md:aspect-[16/10]">
        <div className="text-center">
          <ImageOff className="mx-auto size-10" aria-hidden />
          <p className="mt-2 text-sm">{t('noPhotos')}</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {isDesktop === false ? (
        <MobileCarousel slides={slides} alt={alt} onOpen={openAt} />
      ) : (
        <Mosaic slides={slides} alt={alt} shell={isDesktop === null} onOpen={openAt} />
      )}
      <Lightbox
        open={lightbox.open}
        onOpenChange={(open) => setLightbox((s) => ({ ...s, open }))}
        startIndex={lightbox.index}
        slides={slides}
        alt={alt}
      />
    </>
  );
}

/** Mosaic on desktop; the single hero tile while `shell` (server render and hydration). */
function Mosaic({
  slides,
  alt,
  shell,
  onOpen,
}: {
  slides: Slide[];
  alt: string;
  shell: boolean;
  onOpen: (index: number) => void;
}) {
  const t = useTranslations('common');
  const tg = useTranslations('gallery');
  const total = slides.length;
  const layout = mosaicFor(total);
  const count = Math.min(total, layout.spans.length);
  const tiles = shell ? [0] : Array.from({ length: count }, (_, i) => i);
  const sizes = heroSizes(total);

  return (
    <div className="relative">
      <div
        className={cn(
          'grid aspect-[4/3] grid-cols-1 gap-2 overflow-hidden rounded-2xl bg-muted',
          layout.container,
        )}
      >
        {tiles.map((i) => {
          const slide = slides[i];
          const isVideo = slide.kind === 'video';
          return (
            <Button
              key={i}
              type="button"
              variant="ghost"
              onClick={() => onOpen(i)}
              aria-label={isVideo ? t('playVideoTour') : t('viewPhoto', { index: i + 1 })}
              className={cn(
                'group/tile relative h-full w-full overflow-hidden rounded-none bg-muted p-0 hover:bg-muted active:translate-y-0! focus-visible:ring-inset',
                layout.spans[i],
              )}
            >
              <SlideCover slide={slide} alt={alt} index={i} total={total} sizes={i === 0 ? sizes : TILE_SIZES} priority={i === 0} />
              <span className="pointer-events-none absolute inset-0 bg-black/0 transition group-hover/tile:bg-black/10" />
            </Button>
          );
        })}
      </div>

      {/* Counter for the shell on a phone, until the carousel takes over. */}
      {shell && total > 1 && (
        <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white md:hidden">
          {tg('photoCounter', { current: 1, total })}
        </span>
      )}

      {!shell && total > 1 && (
        <Button
          type="button"
          variant="outline"
          size="md"
          onClick={() => onOpen(0)}
          className="absolute bottom-4 right-4 bg-background/95 font-semibold shadow-md backdrop-blur hover:bg-background"
        >
          <Images aria-hidden /> {tg('showAll')}
        </Button>
      )}
    </div>
  );
}

/**
 * The poster of the video: the uploaded one, checked once in the browser (the app's poster upload is best effort, so its object may
 * not exist) and replaced by the first photo when it does not load. The first render keeps the uploaded one, so the server markup
 * already names it.
 */
function useVideoPoster(uploaded: string | null | undefined, firstPhoto: string | null): string | null {
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!uploaded) return;
    const probe = new window.Image();
    probe.onerror = () => setFailed(uploaded);
    probe.src = uploaded;
    return () => {
      probe.onerror = null;
    };
  }, [uploaded]);
  return chooseVideoPoster(uploaded, failed === uploaded, firstPhoto);
}

/** Loading and failure of one `<video>`: a stalled buffer shows a spinner, a file that cannot be fetched or decoded shows a message. */
function useVideoPlayback() {
  const [failed, setFailed] = useState(false);
  const [buffering, setBuffering] = useState(false);
  return {
    failed,
    buffering,
    // `error` fires on the `<source>` child when the file cannot be loaded, and on the `<video>` when it cannot be decoded
    handlers: {
      onWaiting: () => setBuffering(true),
      onPlaying: () => setBuffering(false),
      onCanPlay: () => setBuffering(false),
      onError: () => setFailed(true),
    },
  };
}

function VideoUnavailable() {
  const t = useTranslations('common');
  return (
    <div role="alert" className="absolute inset-0 grid place-items-center bg-neutral-900 p-6 text-center text-sm text-white/80">
      {t('videoUnavailable')}
    </div>
  );
}

function VideoSpinner() {
  const t = useTranslations('common');
  return (
    <span role="status" aria-label={t('videoLoading')} className="pointer-events-none absolute inset-0 grid place-items-center">
      <Loader2 className="size-9 animate-spin text-white drop-shadow" aria-hidden />
    </span>
  );
}

const TILE_SIZES = '(min-width: 1280px) 200px, 25vw';

/** A tile's media: a photo, or a video's poster (else one of its frames) under a play badge. */
function SlideCover({
  slide,
  alt,
  index,
  total,
  sizes,
  priority,
}: {
  slide: Slide;
  alt: string;
  index: number;
  total: number;
  sizes: string;
  priority?: boolean;
}) {
  const tg = useTranslations('gallery');
  const td = useTranslations('listingDetail');

  if (slide.kind === 'video') {
    return (
      <>
        {slide.poster ? (
          <SafeImage
            src={slide.poster}
            alt={td('videoTourName', { title: alt })}
            sizes={sizes}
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
            <Play className="size-6 translate-x-0.5 fill-current" aria-hidden />
          </span>
        </span>
      </>
    );
  }
  return (
    <SafeImage
      src={slide.src}
      alt={tg('photoAlt', { title: alt, index: index + 1, total })}
      sizes={sizes}
      className="object-cover"
      priority={priority}
      unoptimized={shouldBypassOptimizer(slide.src)}
    />
  );
}

/** Phone gallery: swipe between slides, tap a photo to open the lightbox. */
function MobileCarousel({
  slides,
  alt,
  onOpen,
}: {
  slides: Slide[];
  alt: string;
  onOpen: (index: number) => void;
}) {
  const t = useTranslations('common');
  const tg = useTranslations('gallery');
  const total = slides.length;
  const [api, setApi] = useState<CarouselApi>();
  const [active, setActive] = useState(0);
  // Slides mount when they come within one swipe of the active one, and stay mounted.
  const [reached, setReached] = useState<ReadonlySet<number>>(() => new Set([0, 1, total - 1]));
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playback = useVideoPlayback();

  useEffect(() => {
    if (!api) return;
    const onSelect = () => {
      const i = api.selectedScrollSnap();
      setActive(i);
      setReached((prev) => new Set([...prev, i - 1, i, i + 1].filter((n) => n >= 0 && n < total)));
      // The video slide stays mounted while off-screen: stop it and bring back the play overlay.
      videoRef.current?.pause();
      setPlaying(false);
    };
    api.on('select', onSelect);
    return () => {
      api.off('select', onSelect);
    };
  }, [api, total]);

  const sizes = heroSizes(total);

  return (
    <Carousel
      setApi={setApi}
      opts={{ align: 'start' }}
      aria-label={t('mediaGallery')}
      className="relative overflow-hidden rounded-2xl bg-muted"
    >
      <CarouselContent className="ml-0">
        {slides.map((slide, i) => (
          <CarouselItem
            key={`${slide.src}-${i}`}
            aria-label={tg('photoCounter', { current: i + 1, total })}
            className="relative aspect-[4/3] pl-0"
          >
            {!reached.has(i) ? null : slide.kind === 'video' ? (
              playback.failed ? (
                <VideoUnavailable />
              ) : (
              <>
                <video
                  ref={videoRef}
                  controls
                  preload="metadata"
                  playsInline
                  poster={slide.poster ?? undefined}
                  onPlay={() => setPlaying(true)}
                  onWaiting={playback.handlers.onWaiting}
                  onPlaying={playback.handlers.onPlaying}
                  onCanPlay={playback.handlers.onCanPlay}
                  onError={playback.handlers.onError}
                  className="absolute inset-0 size-full bg-black object-contain"
                >
                  <source src={slide.poster ? slide.src : videoFrameSrc(slide.src)} type={videoMimeType(slide.src)} onError={playback.handlers.onError} />
                </video>
                {playing && playback.buffering && <VideoSpinner />}
                {!playing && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void videoRef.current?.play()}
                    aria-label={t('playVideo')}
                    className="absolute inset-0 h-full w-full rounded-none bg-black/20 p-0 hover:bg-black/30 active:translate-y-0!"
                  >
                    <span className="grid size-16 place-items-center rounded-full bg-white/90 text-black shadow-lg">
                      <Play className="size-7 translate-x-0.5 fill-current" aria-hidden />
                    </span>
                  </Button>
                )}
              </>
              )
            ) : (
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpen(i)}
                aria-label={t('openGallery')}
                className="absolute inset-0 h-full w-full rounded-none p-0 hover:bg-transparent active:translate-y-0! focus-visible:ring-inset"
              >
                <SafeImage
                  src={slide.src}
                  alt={tg('photoAlt', { title: alt, index: i + 1, total })}
                  sizes={sizes}
                  className="object-cover"
                  unoptimized={shouldBypassOptimizer(slide.src)}
                />
              </Button>
            )}
          </CarouselItem>
        ))}
      </CarouselContent>

      <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
        {tg('photoCounter', { current: active + 1, total })}
      </span>

      {total > 1 && total <= 8 && (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
          {slides.map((_, i) => (
            <span
              key={i}
              className={cn('h-1.5 rounded-full bg-white transition-all', i === active ? 'w-4' : 'w-1.5 opacity-60')}
            />
          ))}
        </div>
      )}
    </Carousel>
  );
}

/** Full-screen viewer. The body mounts only while open, so Embla starts at `startIndex` each time. */
function Lightbox({
  open,
  onOpenChange,
  startIndex,
  slides,
  alt,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  startIndex: number;
  slides: Slide[];
  alt: string;
}) {
  const t = useTranslations('common');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-black p-0 text-white ring-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">{t('mediaGallery')}</DialogTitle>
        <LightboxBody slides={slides} alt={alt} startIndex={startIndex} />
      </DialogContent>
    </Dialog>
  );
}

function LightboxBody({ slides, alt, startIndex }: { slides: Slide[]; alt: string; startIndex: number }) {
  const t = useTranslations('common');
  const tg = useTranslations('gallery');
  const total = slides.length;
  const [api, setApi] = useState<CarouselApi>();
  const [active, setActive] = useState(startIndex);
  const railRef = useRef<HTMLDivElement>(null);
  const playback = useVideoPlayback();

  useEffect(() => {
    if (!api) return;
    const onSelect = () => setActive(api.selectedScrollSnap());
    api.on('select', onSelect);
    return () => {
      api.off('select', onSelect);
    };
  }, [api]);

  // Arrow keys work wherever focus is (it starts on the close button, outside the carousel).
  // Listening in the capture phase on `document` is deliberate: the dialog's focus manager stops
  // the event before it bubbles to `window`. When focus is already inside the carousel its own
  // key handler steps, so this one stands down rather than step twice.
  useEffect(() => {
    if (!api) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.closest?.('[data-slot=carousel]')) return;
      if (e.key === 'ArrowRight') api.scrollNext();
      else if (e.key === 'ArrowLeft') api.scrollPrev();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [api]);

  // Keep the current thumbnail in view.
  useEffect(() => {
    railRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [active]);

  const arrow = 'absolute top-1/2 z-10 -translate-y-1/2 bg-white/10 text-white backdrop-blur hover:bg-white/20 hover:text-white';

  return (
    <>
      <div className="flex shrink-0 items-center justify-between px-4 py-2">
        <span className="text-sm font-medium tabular-nums" aria-live="polite">
          {tg('photoCounter', { current: active + 1, total })}
        </span>
        <DialogClose
          render={
            <Button
              variant="ghost"
              size="icon-touch"
              shape="pill"
              className="text-white hover:bg-white/10 hover:text-white"
            />
          }
        >
          <X className="size-6" aria-hidden />
          <span className="sr-only">{t('closeGallery')}</span>
        </DialogClose>
      </div>

      <Carousel
        setApi={setApi}
        opts={{ startIndex, loop: total > 1 }}
        aria-label={t('mediaGallery')}
        className="min-h-0 flex-1"
      >
        <CarouselContent viewportClassName="h-full" className="ml-0 h-full">
          {slides.map((slide, i) => {
            const near = ringDistance(i, active, total) <= 1;
            return (
              <CarouselItem
                key={`${slide.src}-${i}`}
                aria-label={tg('photoCounter', { current: i + 1, total })}
                className="relative h-full pl-0"
              >
                {!near ? null : slide.kind === 'video' ? (
                  i === active ? (
                    playback.failed ? (
                      <VideoUnavailable />
                    ) : (
                      <>
                        <video
                          controls
                          autoPlay
                          muted
                          playsInline
                          preload="auto"
                          poster={slide.poster ?? undefined}
                          onWaiting={playback.handlers.onWaiting}
                          onPlaying={playback.handlers.onPlaying}
                          onCanPlay={playback.handlers.onCanPlay}
                          onError={playback.handlers.onError}
                          className="absolute inset-0 size-full object-contain"
                        >
                          <source src={slide.poster ? slide.src : videoFrameSrc(slide.src)} type={videoMimeType(slide.src)} onError={playback.handlers.onError} />
                        </video>
                        {playback.buffering && <VideoSpinner />}
                      </>
                    )
                  ) : slide.poster ? (
                    <SafeImage src={slide.poster} alt="" sizes="100vw" className="object-contain" unoptimized={shouldBypassOptimizer(slide.poster)} />
                  ) : null
                ) : (
                  <SafeImage
                    src={slide.src}
                    alt={tg('photoAlt', { title: alt, index: i + 1, total })}
                    sizes="100vw"
                    className="object-contain"
                    unoptimized={shouldBypassOptimizer(slide.src)}
                  />
                )}
              </CarouselItem>
            );
          })}
        </CarouselContent>

        {total > 1 && (
          <>
            <Button type="button" variant="ghost" size="icon-touch" shape="pill" aria-label={tg('prev')} onClick={() => api?.scrollPrev()} className={cn(arrow, 'left-3')}>
              <ChevronLeft aria-hidden />
            </Button>
            <Button type="button" variant="ghost" size="icon-touch" shape="pill" aria-label={tg('next')} onClick={() => api?.scrollNext()} className={cn(arrow, 'right-3')}>
              <ChevronRight aria-hidden />
            </Button>
          </>
        )}
      </Carousel>

      {total > 1 && (
        <div ref={railRef} className="flex shrink-0 gap-2 overflow-x-auto p-4">
          {slides.map((slide, i) => (
            <Button
              key={`${slide.src}-${i}`}
              type="button"
              variant="ghost"
              onClick={() => api?.scrollTo(i)}
              aria-label={slide.kind === 'video' ? t('viewVideo') : t('viewPhoto', { index: i + 1 })}
              aria-current={i === active}
              data-active={i === active}
              className={cn(
                'relative h-14 w-20 shrink-0 overflow-hidden rounded p-0 transition hover:bg-transparent focus-visible:ring-white/70',
                i === active ? 'ring-2 ring-white' : 'opacity-50 hover:opacity-100',
              )}
            >
              {slide.kind === 'video' ? (
                <VideoThumb poster={slide.poster} src={slide.src} />
              ) : (
                <SafeImage src={slide.src} alt="" sizes="80px" className="object-cover" unoptimized={shouldBypassOptimizer(slide.src)} />
              )}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

/** Video thumbnail: a still frame (poster photo, else a frame from the video) dimmed behind a play badge. */
function VideoThumb({ poster, src }: { poster: string | null; src: string }) {
  return (
    <span className="absolute inset-0 grid place-items-center bg-black">
      {poster ? (
        <SafeImage src={poster} alt="" sizes="96px" className="object-cover opacity-60" unoptimized={shouldBypassOptimizer(poster)} />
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
        <Play className="size-3.5 translate-x-px fill-current" aria-hidden />
      </span>
    </span>
  );
}
