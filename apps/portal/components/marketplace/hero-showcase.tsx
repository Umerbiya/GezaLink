import Image from 'next/image';
import { MapPin } from 'lucide-react';
import { shouldBypassOptimizer } from '@/lib/image-opt';

export interface HeroShowcaseImage {
  src: string;
  alt: string;
  /** Pre-formatted price string (e.g. "45K ETB/mo") for the chip. */
  price?: string;
  /** Short location line (e.g. "Bole, Addis Ababa") for the chip. */
  location?: string;
}

/**
 * The hero's right-hand visual: one real featured-listing photo and one chip with its price and
 * place. It replaces a pointer-parallax stack (a rAF loop that ran for the life of the page, two
 * floating chips repeating the "verified" claim, an endless Ken-Burns zoom) with something a
 * server can render and a phone can afford (audit C-26, X-07).
 *
 * Decorative: the same listing appears in the featured grid below, so the photo is `aria-hidden`.
 * Falls back to a branded gradient panel when there is no inventory yet.
 */
export function HeroShowcase({ image }: { image: HeroShowcaseImage | undefined }) {
  if (!image) {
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

  return (
    <div className="relative h-full min-h-[300px] w-full overflow-hidden rounded-3xl shadow-2xl shadow-brand/20 ring-1 ring-black/5" aria-hidden="true">
      <Image
        src={image.src}
        alt=""
        fill
        sizes="(max-width: 1024px) 100vw, 45vw"
        className="object-cover"
        priority
        unoptimized={shouldBypassOptimizer(image.src)}
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent" />
      {(image.price || image.location) && (
        <div className="absolute bottom-4 left-4 max-w-[calc(100%-2rem)] rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-xl backdrop-blur">
          {image.price && <p className="text-base font-bold tracking-tight text-foreground">{image.price}</p>}
          {image.location && (
            <p className="mt-0.5 flex items-center gap-1 text-sm text-muted-foreground">
              <MapPin className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">{image.location}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
