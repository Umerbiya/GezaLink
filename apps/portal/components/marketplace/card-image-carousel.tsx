'use client';

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Carousel, CarouselContent, CarouselItem, type CarouselApi } from '@/components/ui/carousel';
import { SafeImage } from '@/components/marketplace/safe-image';
import { shouldBypassOptimizer } from '@/lib/image-opt';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

/**
 * Swipeable photo strip for the listing card, on the shadcn `Carousel` (Embla).
 *
 * One link wraps the whole viewport, so a card has one image target however many photos it has
 * (it used to have one per slide). Only the cover is mounted until the first pointer, touch or
 * focus lands on the card; photos 2…N then mount and load, instead of every card in a 24-card
 * grid fetching all of its photos up front. The arrows are mouse and touch controls and stay out
 * of the tab order: a keyboard user reaches the full gallery from the card's own link.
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
  const [api, setApi] = useState<CarouselApi>();
  const [index, setIndex] = useState(0);
  const [engaged, setEngaged] = useState(false);
  const total = images.length;
  const slides = engaged ? images : images.slice(0, 1);

  useEffect(() => {
    if (!api) return;
    const onSelect = () => setIndex(api.selectedScrollSnap());
    api.on('select', onSelect);
    return () => {
      api.off('select', onSelect);
    };
  }, [api]);

  const arrow = 'absolute top-1/2 z-10 hidden -translate-y-1/2 bg-background/90 opacity-0 shadow-sm backdrop-blur hover:bg-background focus-visible:opacity-100 group-focus-within/carousel:opacity-100 group-hover/carousel:opacity-100 sm:inline-flex';

  return (
    <Carousel
      setApi={setApi}
      opts={{ align: 'start', containScroll: 'trimSnaps' }}
      aria-label={t('photosOf', { title: alt })}
      onPointerEnter={() => setEngaged(true)}
      onPointerDown={() => setEngaged(true)}
      onTouchStart={() => setEngaged(true)}
      onFocusCapture={() => setEngaged(true)}
      className="group/carousel relative aspect-[4/3] w-full overflow-hidden bg-muted"
    >
      <Link href={href} tabIndex={-1} aria-hidden draggable={false} className="block h-full outline-none">
        <CarouselContent viewportClassName="h-full" className="ml-0 h-full">
          {slides.map((src, i) => (
            <CarouselItem
              key={`${src}-${i}`}
              aria-label={t('imageOf', { index: i + 1, total })}
              className="relative h-full pl-0"
            >
              <SafeImage
                src={src}
                alt=""
                sizes={sizes}
                className="object-cover"
                priority={priority && i === 0}
                unoptimized={shouldBypassOptimizer(src)}
                draggable={false}
              />
            </CarouselItem>
          ))}
        </CarouselContent>
      </Link>

      {engaged && index > 0 && (
        <Button type="button" variant="ghost" size="icon" shape="pill" tabIndex={-1} aria-label={tCommon('previousImage')} onClick={() => api?.scrollPrev()} className={cn(arrow, 'left-2')}>
          <ChevronLeft aria-hidden />
        </Button>
      )}
      {engaged && index < total - 1 && (
        <Button type="button" variant="ghost" size="icon" shape="pill" tabIndex={-1} aria-label={tCommon('nextImage')} onClick={() => api?.scrollNext()} className={cn(arrow, 'right-2')}>
          <ChevronRight aria-hidden />
        </Button>
      )}

      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-2.5 flex items-center justify-center gap-1.5">
        {images.map((_, i) => (
          <span
            key={i}
            className={cn('h-1.5 rounded-full bg-white transition-all', i === index ? 'w-4 opacity-95' : 'w-1.5 opacity-60')}
          />
        ))}
      </div>
    </Carousel>
  );
}
