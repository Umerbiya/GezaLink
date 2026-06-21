'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Home, Car, Images, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { getPublicImageUrl } from '@kiraylink/api/public/images';

// ============================================================================
// TYPES
// ============================================================================

export interface GalleryImage {
  url: string;
  alt: string;
}

interface MasonryGalleryProps {
  images: GalleryImage[];
  isRealEstate: boolean;
}

// ============================================================================
// LIGHTBOX
// ============================================================================

function Lightbox({
  images,
  startIndex,
  onClose,
}: {
  images: GalleryImage[];
  startIndex: number;
  onClose: () => void;
}) {
  const [current, setCurrent] = useState(startIndex);

  function prev() {
    setCurrent((i) => (i === 0 ? images.length - 1 : i - 1));
  }
  function next() {
    setCurrent((i) => (i === images.length - 1 ? 0 : i + 1));
  }

  // Close on backdrop click
  function handleBackdrop(e: React.MouseEvent<HTMLDivElement>) {
    if (e.target === e.currentTarget) onClose();
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-sm"
      onClick={handleBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="Image lightbox"
    >
      {/* Close */}
      <button
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
        aria-label="Close lightbox"
      >
        <X size={20} />
      </button>

      {/* Counter */}
      <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-sm font-medium text-white">
        {current + 1} / {images.length}
      </div>

      {/* Prev */}
      {images.length > 1 && (
        <button
          type="button"
          onClick={prev}
          className="absolute left-4 flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
          aria-label="Previous image"
        >
          <ChevronLeft size={24} />
        </button>
      )}

      {/* Image */}
      <div className="mx-16 max-h-[85vh] max-w-[90vw] relative h-[85vh] w-full">
        <Image
          src={getPublicImageUrl(images[current]?.url, 'original')}
          alt={images[current]?.alt || 'Gallery image'}
          fill
          className="object-contain"
          unoptimized
        />
      </div>

      {/* Next */}
      {images.length > 1 && (
        <button
          type="button"
          onClick={next}
          className="absolute right-4 flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
          aria-label="Next image"
        >
          <ChevronRight size={24} />
        </button>
      )}
    </div>
  );
}

// ============================================================================
// PLACEHOLDER — shown when images array is empty
// ============================================================================

function GalleryPlaceholder({ isRealEstate }: { isRealEstate: boolean }) {
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl bg-slate-100">
      {/* Dot grid */}
      <div
        className="absolute inset-0 opacity-40"
        style={{
          backgroundImage: 'radial-gradient(circle, #cbd5e1 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />
      {/* Brand tint */}
      <div
        className="absolute inset-0"
        style={{
          background: isRealEstate
            ? 'radial-gradient(ellipse at 30% 30%, rgba(99,102,241,0.1) 0%, transparent 65%)'
            : 'radial-gradient(ellipse at 70% 70%, rgba(16,185,129,0.1) 0%, transparent 65%)',
        }}
      />
      {/* Icon + label */}
      <div className="relative z-10 flex flex-col items-center gap-3">
        {isRealEstate ? (
          <Home size={64} strokeWidth={0.8} className="text-slate-300" />
        ) : (
          <Car size={64} strokeWidth={0.8} className="text-slate-300" />
        )}
        <p className="text-sm font-semibold uppercase tracking-widest text-slate-400">
          No Photos Available
        </p>
        <p className="text-xs text-slate-400">
          Contact the agent to request media
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// MAIN GALLERY
// ============================================================================

export function MasonryGallery({ images, isRealEstate }: MasonryGalleryProps) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  if (images.length === 0) {
    return (
      <div className="mb-8 aspect-[16/9] w-full overflow-hidden rounded-2xl">
        <GalleryPlaceholder isRealEstate={isRealEstate} />
      </div>
    );
  }

  const hero = images[0];
  const secondaries = images.slice(1, 5); // max 4 secondary images
  const hasGrid = secondaries.length > 0;
  const remainingCount = images.length > 5 ? images.length - 5 : 0;

  return (
    <>
      {/* ── Masonry Layout ────────────────────────────────────────────── */}
      <div className="mb-8 overflow-hidden rounded-2xl">

        {/* Desktop: hero left + 2×2 grid right */}
        <div
          className={`hidden md:grid gap-1 ${hasGrid ? 'grid-cols-2' : 'grid-cols-1'}`}
          style={{ height: '480px' }}
        >
          {/* Hero image */}
          <button
            type="button"
            className="relative h-full w-full overflow-hidden focus:outline-none focus:ring-2 focus:ring-indigo-500"
            onClick={() => setLightboxIndex(0)}
            aria-label={`Open image 1 of ${images.length}`}
          >
            <Image
              src={getPublicImageUrl(hero.url, 'hero')}
              alt={hero.alt}
              fill
              className="object-cover transition-transform duration-500 hover:scale-[1.02]"
              priority
              sizes="100vw"
              placeholder="blur"
              blurDataURL={getPublicImageUrl(hero.url, 'blur')}
            />
            {/* Photo count badge */}
            {images.length > 1 && (
              <span className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
                <Images size={12} />
                {images.length} Photos
              </span>
            )}
          </button>

          {/* 2×2 secondary grid */}
          {hasGrid && (
            <div className="grid grid-cols-2 grid-rows-2 gap-1 h-full">
              {secondaries.map((img, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="relative overflow-hidden focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  onClick={() => setLightboxIndex(idx + 1)}
                  aria-label={`Open image ${idx + 2} of ${images.length}`}
                >
                  <Image
                    src={getPublicImageUrl(img.url, 'card')}
                    alt={img.alt}
                    fill
                    className="object-cover transition-transform duration-500 hover:scale-[1.03]"
                    sizes="(max-width: 1200px) 50vw, 33vw"
                    placeholder="blur"
                    blurDataURL={getPublicImageUrl(img.url, 'blur')}
                  />
                  {/* "See all" overlay on last slot if more images exist */}
                  {idx === 3 && remainingCount > 0 && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/50 backdrop-blur-sm">
                      <span className="text-xl font-bold text-white">
                        +{remainingCount} more
                      </span>
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Mobile: horizontal snapping carousel */}
        <div className="flex snap-x snap-mandatory gap-1 overflow-x-auto md:hidden no-scrollbar">
          {images.map((img, idx) => (
            <button
              key={idx}
              type="button"
              className="relative aspect-[4/3] w-[85vw] flex-shrink-0 snap-center overflow-hidden focus:outline-none"
              onClick={() => setLightboxIndex(idx)}
              aria-label={`Open image ${idx + 1} of ${images.length}`}
            >
              <Image
                src={getPublicImageUrl(img.url, 'card')}
                alt={img.alt}
                fill
                className="object-cover"
                sizes="85vw"
                priority={idx === 0}
                placeholder="blur"
                blurDataURL={getPublicImageUrl(img.url, 'blur')}
              />
            </button>
          ))}
        </div>
      </div>

      {/* ── Lightbox ──────────────────────────────────────────────────── */}
      {lightboxIndex !== null && (
        <Lightbox
          images={images}
          startIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}
