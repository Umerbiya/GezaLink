'use client';

import { useEffect, useState } from 'react';
import { getSavedListings } from './actions';
import Image from 'next/image';
import Link from 'next/link';
import { Bookmark, Building2, MapPin, Trash2, Bed, Bath, Square } from 'lucide-react';

type SavedListing = Awaited<ReturnType<typeof getSavedListings>>[0];

export function SavedListingsClient() {
  const [listings, setListings] = useState<SavedListing[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const loadSaved = async () => {
      try {
        const savedJson = localStorage.getItem('kiraylink_saved_listings');
        if (!savedJson) {
          setIsLoading(false);
          return;
        }

        const ids = JSON.parse(savedJson) as string[];
        if (!Array.isArray(ids) || ids.length === 0) {
          setIsLoading(false);
          return;
        }

        const fetched = await getSavedListings(ids);
        setListings(fetched);
      } catch (err) {
        console.error('Failed to load saved listings', err);
      } finally {
        setIsLoading(false);
      }
    };
    loadSaved();
  }, []);

  const handleRemove = (id: string) => {
    setListings(prev => prev.filter(l => l.id !== id));
    try {
      const savedJson = localStorage.getItem('kiraylink_saved_listings');
      if (savedJson) {
        let ids = JSON.parse(savedJson) as string[];
        ids = ids.filter(savedId => savedId !== id);
        localStorage.setItem('kiraylink_saved_listings', JSON.stringify(ids));
      }
    } catch (err) {
      console.error('Failed to update local storage', err);
    }
  };

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-64 animate-pulse rounded-2xl bg-slate-200" />
        ))}
      </div>
    );
  }

  if (listings.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-sm">
        <Bookmark size={48} className="mx-auto text-slate-300" />
        <h3 className="mt-4 text-lg font-medium text-slate-900">No Saved Listings</h3>
        <p className="mt-2 text-slate-500">Listings you save while browsing will appear here.</p>
        <Link href="/listings" className="mt-6 inline-flex rounded-xl bg-indigo-600 px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-indigo-700">
          Browse Listings
        </Link>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {listings.map(listing => (
        <div key={listing.id} className="group relative flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md">
          {/* Image */}
          <Link href={`/listings/${listing.id}`} className="relative h-48 w-full overflow-hidden bg-slate-100 block">
            {listing.primary_image_url ? (
              <Image src={listing.primary_image_url} alt={listing.title} fill className="object-cover transition-transform duration-300 group-hover:scale-105" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-slate-400">
                <Building2 size={32} />
              </div>
            )}
            <div className="absolute left-3 top-3 flex gap-1.5">
              {listing.listing_tier === 'tier_2_premium' && (
                <span className="rounded-full bg-amber-400 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-900 shadow-sm">
                  Premium
                </span>
              )}
            </div>
          </Link>

          {/* Remove Button */}
          <button
            onClick={(e) => { e.preventDefault(); handleRemove(listing.id); }}
            className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-600 shadow-sm backdrop-blur-sm transition-colors hover:bg-rose-50 hover:text-rose-600"
            aria-label="Remove from saved"
          >
            <Trash2 size={16} />
          </button>

          {/* Content */}
          <div className="flex flex-1 flex-col p-4">
            <Link href={`/listings/${listing.id}`} className="block">
              <div className="flex items-center justify-between gap-2">
                <p className="text-lg font-bold text-slate-900 line-clamp-1">ETB {Number(listing.price).toLocaleString()}</p>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{listing.purpose}</p>
              </div>
              <h3 className="mt-1 text-sm font-medium text-slate-700 line-clamp-1">{listing.title}</h3>
              <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
                <MapPin size={12} className="text-indigo-500" /> {listing.sub_city_name}
              </p>
            </Link>

            <div className="mt-auto pt-4 flex items-center justify-between border-t border-slate-100 text-xs font-medium text-slate-600">
              <span className="flex items-center gap-1.5"><Bed size={14} className="text-slate-400" /> {listing.bedrooms}</span>
              <span className="flex items-center gap-1.5"><Bath size={14} className="text-slate-400" /> {listing.bathrooms}</span>
              {listing.area_sqm && (
                <span className="flex items-center gap-1.5"><Square size={14} className="text-slate-400" /> {listing.area_sqm}m²</span>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
