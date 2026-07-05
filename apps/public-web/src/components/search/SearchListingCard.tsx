'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  MapPin, Star, Images, BedDouble, Bath,
  Maximize2, Sofa, ArrowRight, Clock,
} from 'lucide-react';
import type { SearchListingResult } from '@Gezalink/api/public/search';
import { getPublicImageUrl } from '@Gezalink/api/public/images';
import { formatEtbCompact } from '@/src/lib/format-price';
import Image from 'next/image';
import { useLocale } from 'next-intl';

// ============================================================================
// HELPERS
// ============================================================================

function timeAgo(iso: string | null): string {
  if (!iso) return '';
  const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  const d = Math.floor(secs / 86400);
  return d === 1 ? '1d ago' : `${d}d ago`;
}

const PURPOSE_LABEL: Record<string, string> = { sale: 'For Sale', rent: 'For Rent' };
const TYPE_LABEL: Record<string, string> = {
  house: 'House', apartment: 'Apartment', condo: 'Condo',
  commercial: 'Commercial', land: 'Land',
};

// ============================================================================
// DEMOTED OVERLAY — rendered over the card image
// ============================================================================

function DemotedBadge() {
  return (
    <div className="absolute inset-0 flex items-end bg-gradient-to-t from-black/70 via-black/10 to-transparent">
      <span className="m-3 inline-flex items-center gap-1.5 rounded-full bg-amber-500/90 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
        <Clock size={10} />
        Listing pending renewal
      </span>
    </div>
  );
}

// ============================================================================
// GRID CARD — default 2-col mobile / 3-col desktop
// ============================================================================

export function SearchListingCard({ listing }: { listing: SearchListingResult }) {
  const locale = useLocale();
  const isPremium = listing.listing_tier === 'tier_2_premium';
  const href = `/listings/${listing.id}`;
  const isLocked = listing.status === 'rented' || listing.status === 'sold';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Wrapper = (isLocked ? 'div' : Link) as any;
  const wrapperProps = isLocked ? {} : { href };

  return (
    <Wrapper
      {...wrapperProps}
      id={`listing-card-${listing.id}`}
      className={`
        group block overflow-hidden rounded-xl border bg-white shadow-sm
        transition-shadow duration-300 hover:shadow-md
        focus:outline-none focus:ring-2 focus:ring-zinc-900/30
        ${listing.is_demoted ? 'opacity-70 hover:opacity-90 border-amber-200' : 'border-slate-200'}
      `}
    >
      <motion.div
        className="flex h-full flex-col"
        whileHover={{ y: -2 }}
        transition={{ type: 'spring', stiffness: 300, damping: 24 }}
      >
        {/* ── Image ─────────────────────────────────────────────────── */}
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
          {listing.primary_image_url ? (
            <Image
              src={getPublicImageUrl(listing.primary_image_url, 'card')}
              alt={listing.title}
              fill
              className="object-cover transition-transform duration-500 ease-out group-hover:scale-105"
              sizes="(max-width: 768px) 50vw, (max-width: 1200px) 33vw, 25vw"
              placeholder="blur"
              blurDataURL={getPublicImageUrl(listing.primary_image_url, 'blur')}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
              <MapPin size={28} className="text-slate-300" />
            </div>
          )}

          {/* Gradient overlay */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-transparent" />

          {/* FOMO Overlay */}
          {isLocked && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 backdrop-blur-[2px]">
              <span className="text-xl font-black tracking-widest text-white uppercase drop-shadow-md">
                {listing.status === 'rented' ? 'RENTED' : 'SOLD'}
              </span>
            </div>
          )}

          {/* Demoted overlay */}
          {listing.is_demoted && <DemotedBadge />}

          {/* Top-left: premium badge or purpose */}
          <div className="absolute left-3 top-3 flex items-center gap-1.5">
            {isPremium ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">
                <Star size={10} fill="currentColor" /> PREMIUM
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full border border-white/20 bg-black/40 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                {TYPE_LABEL[listing.property_type] ?? listing.property_type}
              </span>
            )}
            <span className={`
            inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold
            ${listing.purpose === 'rent'
                ? 'bg-zinc-800/90 text-white'
                : 'bg-emerald-500/90 text-white'
              }
          `}>
              {PURPOSE_LABEL[listing.purpose] ?? listing.purpose}
            </span>
          </div>

          {/* Top-right: image count */}
          {listing.image_count > 1 && (
            <div className="absolute right-3 top-3">
              <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/40 px-2 py-0.5 text-[11px] text-white backdrop-blur-sm">
                <Images size={10} /> {listing.image_count}
              </span>
            </div>
          )}
        </div>

        {/* ── Content ───────────────────────────────────────────────── */}
        <div className="flex flex-1 flex-col gap-2 p-3.5">
          <h3 className="line-clamp-1 text-[14px] font-semibold tracking-tight text-slate-900">
            {listing.title}
          </h3>

          <p className="text-lg font-extrabold tracking-tight text-slate-900">
            {formatEtbCompact(listing.price, locale as 'en' | 'am')}
            {listing.purpose === 'rent' && (
              <span className="ml-1 text-xs font-normal text-slate-400">/mo</span>
            )}
          </p>

          {/* Specs row */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            {listing.bedrooms > 0 && (
              <span className="flex items-center gap-1">
                <BedDouble size={11} className="text-slate-400" />
                {listing.bedrooms} Bed{listing.bedrooms > 1 ? 's' : ''}
              </span>
            )}
            {listing.bathrooms > 0 && (
              <span className="flex items-center gap-1">
                <Bath size={11} className="text-slate-400" />
                {listing.bathrooms} Bath{listing.bathrooms > 1 ? 's' : ''}
              </span>
            )}
            {listing.area_sqm && (
              <span className="flex items-center gap-1">
                <Maximize2 size={11} className="text-slate-400" />
                {listing.area_sqm} sqm
              </span>
            )}
            {listing.is_furnished && (
              <span className="flex items-center gap-1">
                <Sofa size={11} className="text-slate-400" /> Furnished
              </span>
            )}
          </div>

          {/* Location */}
          <div className="flex items-center gap-1 text-xs text-slate-500">
            <MapPin size={11} className="flex-shrink-0 text-zinc-500" />
            <span className="truncate">{listing.sub_city.name}</span>
            {listing.activated_at && (
              <span className="ml-auto flex-shrink-0 text-slate-400">
                {timeAgo(listing.activated_at)}
              </span>
            )}
          </div>

          <div className="flex-1" />

          {/* CTA */}
          <div className="mt-1 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-[13px] font-semibold text-slate-700 transition-all group-hover:bg-indigo-600 group-hover:text-white">
            View Details
            <ArrowRight size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" />
          </div>
        </div>
      </motion.div>
    </Wrapper>
  );
}

// ============================================================================
// LIST-VIEW CARD — horizontal, more metadata
// ============================================================================

export function SearchListingListCard({ listing }: { listing: SearchListingResult }) {
  const locale = useLocale();
  const isPremium = listing.listing_tier === 'tier_2_premium';
  const href = `/listings/${listing.id}`;
  const isLocked = listing.status === 'rented' || listing.status === 'sold';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Wrapper = (isLocked ? 'div' : Link) as any;
  const wrapperProps = isLocked ? {} : { href };

  return (
    <Wrapper
      {...wrapperProps}
      id={`listing-list-${listing.id}`}
      className={`
        group flex overflow-hidden rounded-xl border bg-white shadow-sm
        transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md
        focus:outline-none focus:ring-2 focus:ring-zinc-900/30
        ${listing.is_demoted ? 'opacity-70 border-amber-200' : 'border-slate-200'}
      `}
    >
      {/* ── Thumbnail ──────────────────────────────────────────────── */}
      <div className="relative w-48 flex-shrink-0 overflow-hidden bg-slate-100 sm:w-56">
        {listing.primary_image_url ? (
          <Image
            src={getPublicImageUrl(listing.primary_image_url, 'thumbnail')}
            alt={listing.title}
            fill
            className="object-cover transition-transform duration-500 group-hover:scale-105"
            sizes="80px"
            placeholder="blur"
            blurDataURL={getPublicImageUrl(listing.primary_image_url, 'blur')}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
            <MapPin size={24} className="text-slate-300" />
          </div>
        )}
        {listing.is_demoted && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/30">
            <span className="rounded-full bg-amber-500/90 px-2.5 py-1 text-[10px] font-semibold text-white">
              Pending Renewal
            </span>
          </div>
        )}
        {isLocked && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 backdrop-blur-[2px]">
            <span className="text-xl font-black tracking-widest text-white uppercase drop-shadow-md">
              {listing.status === 'rented' ? 'RENTED' : 'SOLD'}
            </span>
          </div>
        )}
      </div>

      {/* ── Content ───────────────────────────────────────────────── */}
      <div className="flex flex-1 flex-col justify-between gap-3 p-4">
        {/* Top */}
        <div className="flex flex-col gap-2">
          {/* Badges */}
          <div className="flex flex-wrap items-center gap-1.5">
            {isPremium && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-700">
                <Star size={9} fill="currentColor" /> PREMIUM
              </span>
            )}
            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${listing.purpose === 'rent' ? 'bg-zinc-200 text-zinc-800' : 'bg-emerald-100 text-emerald-700'
              }`}>
              {PURPOSE_LABEL[listing.purpose]}
            </span>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
              {TYPE_LABEL[listing.property_type] ?? listing.property_type}
            </span>
          </div>

          <h3 className="line-clamp-2 text-[15px] font-semibold tracking-tight text-slate-900 group-hover:text-zinc-900 transition-colors">
            {listing.title}
          </h3>

          {/* Specs */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
            {listing.bedrooms > 0 && (
              <span className="flex items-center gap-1.5">
                <BedDouble size={12} className="text-slate-400" />
                {listing.bedrooms} Bedroom{listing.bedrooms > 1 ? 's' : ''}
              </span>
            )}
            {listing.bathrooms > 0 && (
              <span className="flex items-center gap-1.5">
                <Bath size={12} className="text-slate-400" />
                {listing.bathrooms} Bathroom{listing.bathrooms > 1 ? 's' : ''}
              </span>
            )}
            {listing.area_sqm && (
              <span className="flex items-center gap-1.5">
                <Maximize2 size={12} className="text-slate-400" />
                {listing.area_sqm} sqm
              </span>
            )}
            {listing.is_furnished && (
              <span className="flex items-center gap-1.5">
                <Sofa size={12} className="text-slate-400" /> Furnished
              </span>
            )}
          </div>
        </div>

        {/* Bottom */}
        <div className="flex items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-lg font-extrabold tracking-tight text-slate-900">
              {formatEtbCompact(listing.price, locale as 'en' | 'am')}
              {listing.purpose === 'rent' && (
                <span className="ml-1 text-xs font-normal text-slate-400">/mo</span>
              )}
            </p>
            <div className="flex items-center gap-1 text-xs text-slate-500">
              <MapPin size={11} className="text-zinc-500" />
              <span>{listing.sub_city.name}</span>
              {listing.activated_at && (
                <span className="ml-2 text-slate-400">{timeAgo(listing.activated_at)}</span>
              )}
            </div>
          </div>

          <div className="flex-shrink-0 flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white opacity-0 transition-all duration-200 group-hover:opacity-100">
            View <ArrowRight size={12} />
          </div>
        </div>
      </div>
    </Wrapper>
  );
}
