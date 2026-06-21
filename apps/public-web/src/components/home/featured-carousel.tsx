'use client';

import Link from 'next/link';
import { useRef, useState, useCallback } from 'react';
import {
  Star,
  MapPin,
  BedDouble,
  Bath,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Building2,
} from 'lucide-react';
import type { PublicListing } from '@/src/lib/public-types';
import { formatEtbCompact } from '@/src/lib/format-price';
import Image from 'next/image';
import { getPublicImageUrl } from '@kiraylink/api/public/images';
import { useLocale } from 'next-intl';

// ============================================================================
// LABEL MAPS
// ============================================================================

const PURPOSE_LABELS: Record<string, string> = { sale: 'For Sale', rent: 'For Rent' };
const TYPE_LABELS: Record<string, string> = {
  house: 'House', apartment: 'Apartment', condo: 'Condo', commercial: 'Commercial', land: 'Land',
};

// ============================================================================
// LISTING CARD
// ============================================================================

function FeaturedCard({ listing }: { listing: PublicListing }) {
  const locale = useLocale();

  return (
    <Link
      href={`/listings/${listing.id}`}
      id={`featured-card-${listing.id}`}
      className="group relative flex w-[300px] flex-shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-indigo-100/50"
    >
      {/* Image */}
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100">
        {listing.primary_image_url ? (
          <Image
            src={getPublicImageUrl(listing.primary_image_url, 'card')}
            alt={listing.title}
            fill
            className="object-cover transition-transform duration-700 group-hover:scale-110"
            sizes="(max-width: 768px) 300px, 400px"
            placeholder="blur"
            blurDataURL={getPublicImageUrl(listing.primary_image_url, 'blur')}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
            <Building2 size={48} strokeWidth={0.8} className="text-slate-300" />
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent" />

        {listing.is_boosted && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 text-[10px] font-bold text-white shadow">
            <Star size={9} fill="currentColor" />
            FEATURED
          </span>
        )}

        <span className={`absolute right-3 top-3 rounded-full px-2.5 py-1 text-[10px] font-bold tracking-wide ${
          listing.purpose === 'rent' ? 'bg-emerald-600 text-white' : 'bg-indigo-600 text-white'
        }`}>
          {PURPOSE_LABELS[listing.purpose] ?? listing.purpose}
        </span>

        <p className="absolute bottom-3 left-3 text-base font-extrabold tracking-tight text-white drop-shadow-sm">
          {formatEtbCompact(listing.price, locale as 'en' | 'am')}
        </p>
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col gap-2 p-4">
        <span className="w-fit rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
          {TYPE_LABELS[listing.property_type] ?? listing.property_type}
        </span>

        <h3 className="line-clamp-2 text-sm font-bold leading-snug tracking-tight text-slate-900">
          {listing.title}
        </h3>

        <div className="flex items-center gap-3 text-[12px] text-slate-500">
          {listing.bedrooms > 0 && (
            <span className="flex items-center gap-1"><BedDouble size={12} className="text-indigo-400" />{listing.bedrooms} Bed</span>
          )}
          {listing.bathrooms > 0 && (
            <span className="flex items-center gap-1"><Bath size={12} className="text-indigo-400" />{listing.bathrooms} Bath</span>
          )}
          {listing.area_sqm && (
            <span className="flex items-center gap-1"><Maximize2 size={11} className="text-indigo-400" />{parseFloat(listing.area_sqm).toFixed(0)} m²</span>
          )}
        </div>

        <div className="flex items-center gap-1 text-[11px] text-slate-400">
          <MapPin size={11} className="flex-shrink-0 text-indigo-500" />
          <span className="line-clamp-1">{listing.sub_city.name}</span>
        </div>

        <div className="mt-auto flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600 transition-all group-hover:bg-indigo-600 group-hover:text-white">
          View Details
          <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
        </div>
      </div>
    </Link>
  );
}

// ============================================================================
// FEATURED CAROUSEL
// ============================================================================

interface FeaturedCarouselProps {
  listings: PublicListing[];
  viewAllHref: string;
}

export function FeaturedCarousel({ listings, viewAllHref }: FeaturedCarouselProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);
  const SCROLL_AMOUNT = 320;

  const updateScrollState = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 4);
  }, []);

  const scroll = (dir: 'left' | 'right') => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir === 'left' ? -SCROLL_AMOUNT : SCROLL_AMOUNT, behavior: 'smooth' });
    setTimeout(updateScrollState, 350);
  };

  if (listings.length === 0) return null;

  return (
    <div className="relative">
      {/* Left arrow */}
      <button onClick={() => scroll('left')} aria-label="Scroll left"
        className={`absolute -left-5 top-1/2 z-10 hidden -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white p-2.5 shadow-md transition-all hover:border-indigo-300 hover:text-indigo-600 md:flex ${canScrollLeft ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <ChevronLeft size={18} />
      </button>

      {/* Track */}
      <div ref={trackRef} onScroll={updateScrollState}
        className="flex gap-4 overflow-x-auto pb-3 no-scrollbar snap-x snap-mandatory">
        {listings.map((l) => <FeaturedCard key={l.id} listing={l} />)}

        {/* See all terminal card */}
        <Link href={viewAllHref}
          className="group flex w-[240px] flex-shrink-0 snap-start flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 p-6 text-center transition-colors hover:border-indigo-300 hover:bg-indigo-50">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-indigo-100 text-indigo-600 transition-colors group-hover:bg-indigo-600 group-hover:text-white">
            <ArrowRight size={22} />
          </div>
          <p className="text-sm font-bold text-slate-700 group-hover:text-indigo-700">Browse All Featured</p>
          <p className="text-xs text-slate-400">See the full inventory</p>
        </Link>
      </div>

      {/* Right arrow */}
      <button onClick={() => scroll('right')} aria-label="Scroll right"
        className={`absolute -right-5 top-1/2 z-10 hidden -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white p-2.5 shadow-md transition-all hover:border-indigo-300 hover:text-indigo-600 md:flex ${canScrollRight ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <ChevronRight size={18} />
      </button>
    </div>
  );
}
