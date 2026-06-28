'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  Home,
  MapPin,
  Star,
  Images,
  Heart,
  Layers,
  Ruler,
  Sofa,
  ArrowRight,
} from 'lucide-react';
import type { SanitizedListing } from '@/src/lib/data-masking';
import Image from 'next/image';
import { getPublicImageUrl } from '@kiraylink/api/public/images';

// ============================================================================
// HELPERS
// ============================================================================

function formatCurrency(val: string): string {
  const num = parseFloat(val);
  if (isNaN(num)) return 'ETB 0';
  if (num >= 1_000_000) {
    return `ETB ${(num / 1_000_000).toFixed(1)}M`;
  }
  if (num >= 1_000) {
    return `ETB ${(num / 1_000).toFixed(0)}K`;
  }
  return `ETB ${num.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

function humaniseSubCity(raw: string): string {
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
}

// ============================================================================
// PLACEHOLDER CANVAS — shown when no media is available
// ============================================================================

function ListingPlaceholder() {
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-slate-100">
      {/* Subtle dot-grid pattern */}
      <div
        className="absolute inset-0 opacity-30"
        style={{
          backgroundImage:
            'radial-gradient(circle, #cbd5e1 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />
      {/* Brand colour tint */}
      <div
        className="absolute inset-0"
        style={{
          background: 'radial-gradient(ellipse at 40% 40%, rgba(99,102,241,0.08) 0%, transparent 70%)',
        }}
      />
      {/* Central silhouette icon */}
      <div className="relative z-10 flex flex-col items-center gap-2">
        <Home className="h-14 w-14 text-slate-300" strokeWidth={1} />
        <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
          No Photo
        </span>
      </div>
    </div>
  );
}

// ============================================================================
// HEART TOGGLE (saved state — purely local, no persistence)
// ============================================================================

function SavedToggle({ listingId }: { listingId: string }) {
  const [saved, setSaved] = useState(false);
  return (
    <button
      type="button"
      id={`save-listing-${listingId}`}
      aria-label={saved ? 'Remove from saved homes' : 'Save this listing'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setSaved((prev) => !prev);
      }}
      className={`
        flex h-8 w-8 items-center justify-center rounded-full shadow-sm backdrop-blur-md
        border transition-all duration-200
        ${
          saved
            ? 'border-rose-300/40 bg-rose-500/90 text-white'
            : 'border-white/20 bg-black/30 text-white hover:bg-black/50'
        }
      `}
    >
      <Heart
        size={14}
        className={saved ? 'fill-current' : ''}
      />
    </button>
  );
}

// ============================================================================
// SPEC ROW — "3 Beds • 2 Baths • 140 sqm" style bullet string
// ============================================================================

interface SpecItem {
  icon: React.ReactNode;
  label: string;
}

function SpecRow({ items }: { items: SpecItem[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {items.map((item, i) => (
        <span key={i} className="flex items-center gap-1 text-xs text-slate-500">
          {i > 0 && <span className="text-slate-300">•</span>}
          <span className="text-slate-400">{item.icon}</span>
          <span>{item.label}</span>
        </span>
      ))}
    </div>
  );
}

// ============================================================================
// MAIN CARD
// ============================================================================

export function SearchListingCard({ listing }: { listing: SanitizedListing }) {
  const isPremium = listing.tier === 'tier_2_premium';
  const detailHref = `/listings/${listing.id}`;

  // ── Build spec items ───────────────────────────────────────────────────────
  const specItems: SpecItem[] = [];

  if (listing.propertyMeta) {
    const meta = listing.propertyMeta;
    if (meta.floorCount > 0) {
      specItems.push({
        icon: <Layers size={11} />,
        label: `${meta.floorCount} Floor${meta.floorCount > 1 ? 's' : ''}`,
      });
    }
    if (meta.isFurnished) {
      specItems.push({ icon: <Sofa size={11} />, label: 'Furnished' });
    }
    if (meta.woreda) {
      specItems.push({ icon: <Ruler size={11} />, label: `Woreda ${meta.woreda}` });
    }
  }

  const isLocked = listing.status === 'rented' || listing.status === 'sold';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Wrapper = (isLocked ? 'div' : Link) as any;
  const wrapperProps = isLocked ? {} : { href: detailHref };

  return (
    <Wrapper
      {...wrapperProps}
      id={`listing-card-${listing.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-all duration-300 hover:shadow-md hover:-translate-y-0.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
    >
      {/* ── Image Canvas (16:10) ─────────────────────────────────────────── */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
        {/* FOMO Overlay */}
        {isLocked && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 backdrop-blur-[2px]">
            <span className="text-xl font-black tracking-widest text-white uppercase drop-shadow-md">
              {listing.status === 'rented' ? 'RENTED' : 'SOLD'}
            </span>
          </div>
        )}
        {listing.primaryImageUrl ? (
          <Image
            src={getPublicImageUrl(listing.primaryImageUrl, 'card')}
            alt={listing.title}
            fill
            className="object-cover transition-transform duration-500 ease-out group-hover:scale-105"
            sizes="(max-width: 768px) 50vw, (max-width: 1200px) 33vw, 25vw"
            placeholder="blur"
            blurDataURL={getPublicImageUrl(listing.primaryImageUrl, 'blur')}
          />
        ) : (
          <ListingPlaceholder />
        )}

        {/* Subtle gradient overlay for text legibility */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-transparent" />

        {/* ── Top-left: Premium badge OR Category chip ──────────────────── */}
        <div className="absolute left-3 top-3 flex items-center gap-1.5">
          {isPremium ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">
              <Star size={10} fill="currentColor" />
              PREMIUM
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/40 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
              <Layers size={10} className="text-indigo-300" />
              Property
            </span>
          )}
        </div>

        {/* ── Top-right: Save (heart) toggle ───────────────────────────── */}
        <div className="absolute right-3 top-3">
          <SavedToggle listingId={listing.id} />
        </div>

        {/* ── Bottom-right: Image count pill ───────────────────────────── */}
        {listing.imageCount > 1 && (
          <div className="absolute bottom-3 right-3">
            <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/40 px-2 py-0.5 text-[11px] text-white backdrop-blur-sm">
              <Images size={10} />
              {listing.imageCount}
            </span>
          </div>
        )}
      </div>

      {/* ── Content Matrix ─────────────────────────────────────────────── */}
      <div className="flex flex-1 flex-col gap-2.5 p-4">

        {/* Title */}
        <h3 className="line-clamp-1 text-[15px] font-semibold tracking-tight text-slate-900">
          {listing.title}
        </h3>

        {/* Price — dominant */}
        <p className="text-xl font-extrabold tracking-tight text-slate-900">
          {formatCurrency(listing.price)}
        </p>

        {/* Spec counters */}
        {specItems.length > 0 && <SpecRow items={specItems} />}

        {/* Location indicator */}
        <div className="flex items-center gap-1 text-xs text-slate-500">
          <MapPin size={12} className="flex-shrink-0 text-indigo-500" />
          <span>
            {listing.locationHint ?? humaniseSubCity(listing.subCity)}
          </span>
        </div>

        {/* Spacer */}
        <div className="flex-1" />

        {/* CTA strip */}
        <div className="mt-1 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-700 transition-all group-hover:bg-indigo-600 group-hover:text-white">
          View Details
          <ArrowRight
            size={15}
            className="transition-transform duration-200 group-hover:translate-x-0.5"
          />
        </div>
      </div>
    </Wrapper>
  );
}
