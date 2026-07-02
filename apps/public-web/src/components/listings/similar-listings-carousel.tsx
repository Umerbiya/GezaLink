'use client';

import Link from 'next/link';
import Image from 'next/image';
import useEmblaCarousel from 'embla-carousel-react';
import { MapPin, Building2, Sofa, Layers } from 'lucide-react';
import { getPublicImageUrl } from '@kiraylink/api/public/images';
import type { SimilarListing } from '@kiraylink/api/public/listing-detail';

function formatCurrency(val: string): string {
  const num = parseFloat(val);
  if (isNaN(num)) return 'ETB 0';
  return `ETB ${num.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function SimilarCard({ item, className }: { item: SimilarListing; className?: string }) {
  return (
    <Link
      href={`/listings/${item.id}`}
      className={`group relative rounded-2xl border border-slate-200 bg-white p-3 shadow-sm transition-all hover:shadow-md ${className ?? ''}`}
    >
      <div className="relative aspect-4/3 w-full overflow-hidden rounded-xl bg-slate-100">
        {item.primary_image_url ? (
          <Image
            src={getPublicImageUrl(item.primary_image_url, 'card')}
            alt={item.title}
            fill
            className="object-cover transition-transform duration-300 group-hover:scale-105"
            sizes="(max-width: 768px) 85vw, 33vw"
            placeholder="blur"
            blurDataURL={getPublicImageUrl(item.primary_image_url, 'blur')}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-slate-400">No Image</div>
        )}
        <div className="absolute left-2 top-2 flex flex-col gap-1.5">
          {item.is_boosted && (
            <span className="rounded bg-yellow-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-yellow-900 shadow-sm">
              Featured
            </span>
          )}
          {item.listing_tier === 'tier_2_premium' && (
            <span className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white shadow-sm">
              Premium
            </span>
          )}
        </div>
        <div className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 backdrop-blur-sm">
          <p className="text-sm font-bold text-white">{formatCurrency(item.price)}</p>
        </div>
      </div>
      <div className="mt-3">
        <h3 className="truncate text-base font-semibold text-slate-900 transition-colors group-hover:text-zinc-900">
          {item.title}
        </h3>
        <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
          <MapPin size={12} /> {item.sub_city.name}
        </p>
        <div className="mt-3 flex items-center gap-3 text-xs font-medium text-slate-600">
          {item.bedrooms > 0 && (
            <span className="flex items-center gap-1"><Building2 size={14} /> {item.bedrooms} Beds</span>
          )}
          {item.bathrooms > 0 && (
            <span className="flex items-center gap-1"><Sofa size={14} /> {item.bathrooms} Baths</span>
          )}
          {item.area_sqm && (
            <span className="flex items-center gap-1"><Layers size={14} /> {item.area_sqm} m²</span>
          )}
        </div>
      </div>
    </Link>
  );
}

export function SimilarListingsCarousel({ items }: { items: SimilarListing[] }) {
  const [emblaRef] = useEmblaCarousel({ loop: false, align: 'start', containScroll: 'trimSnaps' });

  return (
    <>
      {/* Mobile: swipeable carousel */}
      <div className="overflow-hidden sm:hidden" ref={emblaRef}>
        <div className="flex gap-4">
          {items.map((item) => (
            <SimilarCard key={item.id} item={item} className="w-[280px] flex-shrink-0" />
          ))}
        </div>
      </div>

      {/* Desktop: grid */}
      <div className="hidden gap-6 sm:grid sm:grid-cols-2 md:grid-cols-3">
        {items.map((item) => (
          <SimilarCard key={item.id} item={item} />
        ))}
      </div>
    </>
  );
}
