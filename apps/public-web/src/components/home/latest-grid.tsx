import Link from 'next/link';
import { BedDouble, Bath, Maximize2, MapPin, Building2, Star } from 'lucide-react';
import type { PublicListing } from '@/src/lib/public-types';
import { formatEtbCompact } from '@/src/lib/format-price';
import Image from 'next/image';
import { getPublicImageUrl } from '@kiraylink/api/public/images';
import { useLocale } from 'next-intl';

const PURPOSE_LABELS: Record<string, string> = { sale: 'For Sale', rent: 'For Rent' };
const TYPE_LABELS: Record<string, string> = {
  house: 'House', apartment: 'Apartment', condo: 'Condo', commercial: 'Commercial', land: 'Land',
};

// ── Grid Card ────────────────────────────────────────────────────────────────

function LatestCard({ listing, locale }: { listing: PublicListing, locale: 'en' | 'am' }) {
  return (
    <Link
      href={`/listings/${listing.id}`}
      id={`latest-card-${listing.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
        {listing.primary_image_url ? (
          <Image
            src={getPublicImageUrl(listing.primary_image_url, 'card')}
            alt={listing.title}
            fill
            className="object-cover transition-transform duration-500 group-hover:scale-105"
            sizes="(max-width: 768px) 50vw, (max-width: 1200px) 33vw, 25vw"
            placeholder="blur"
            blurDataURL={getPublicImageUrl(listing.primary_image_url, 'blur')}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
            <Building2 size={36} strokeWidth={0.8} className="text-slate-300" />
          </div>
        )}
        <span className={`absolute right-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-bold ${listing.purpose === 'rent' ? 'bg-emerald-600 text-white' : 'bg-indigo-600 text-white'}`}>
          {PURPOSE_LABELS[listing.purpose] ?? listing.purpose}
        </span>
        {listing.is_boosted && (
          <span className="absolute left-2 top-2 flex items-center justify-center rounded-full bg-amber-500 p-1">
            <Star size={8} fill="currentColor" className="text-white" />
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
          {TYPE_LABELS[listing.property_type] ?? listing.property_type}
        </span>
        <h3 className="line-clamp-2 text-sm font-bold leading-snug text-slate-900">{listing.title}</h3>
        <p className="text-base font-extrabold tracking-tight text-indigo-700">{formatEtbCompact(listing.price, locale)}</p>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
          {listing.bedrooms > 0 && <span className="flex items-center gap-1"><BedDouble size={11} className="text-slate-400" />{listing.bedrooms}</span>}
          {listing.bathrooms > 0 && <span className="flex items-center gap-1"><Bath size={11} className="text-slate-400" />{listing.bathrooms}</span>}
          {listing.area_sqm && <span className="flex items-center gap-1"><Maximize2 size={10} className="text-slate-400" />{parseFloat(listing.area_sqm).toFixed(0)} m²</span>}
        </div>
        <div className="flex items-center gap-1 text-[11px] text-slate-400">
          <MapPin size={10} className="flex-shrink-0 text-indigo-400" />
          <span className="line-clamp-1">{listing.sub_city.name}</span>
        </div>
      </div>
    </Link>
  );
}

// ── Grid ─────────────────────────────────────────────────────────────────────

export function LatestListingsGrid({ listings }: { listings: PublicListing[] }) {
  const locale = useLocale();

  if (listings.length === 0) {
    return (
      <div className="col-span-full flex flex-col items-center justify-center py-20 text-slate-400">
        <Building2 size={48} strokeWidth={0.8} />
        <p className="mt-4 text-sm font-medium">No active listings yet.</p>
        <p className="text-xs">Check back soon — new properties are added daily.</p>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4" aria-label="Latest listings">
      {listings.map((l) => <LatestCard key={l.id} listing={l} locale={locale as 'en' | 'am'} />)}
    </div>
  );
}
