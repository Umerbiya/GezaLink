'use client';

import { useState, useEffect, useTransition } from 'react';
import dynamic from 'next/dynamic';
import { useSearchFilters } from '@kiraylink/ui-web/web/useSearchFilters';
import { FilterSidebar, MobileFilterSheet } from '@/src/components/search/FilterPanel';
import { fetchMapPins } from './actions';
import type { MapPin, LatLng } from '@kiraylink/api/public/map';
import { MapPin as MapPinIcon, List as ListIcon, Filter, X } from 'lucide-react';
import Link from 'next/link';
import { searchListings } from '@kiraylink/api/public/search';
import Image from 'next/image';
import { getPublicImageUrl } from '@kiraylink/api/public/images';
import { useLocale } from 'next-intl';

const ListingMap = dynamic(() => import('@kiraylink/ui-web/web/ListingMap'), { 
  ssr: false,
  loading: () => (
    <div className="relative flex h-full w-full items-center justify-center bg-slate-100 overflow-hidden">
      <Image 
        src="https://tile.openstreetmap.org/12/2455/2056.png" 
        alt="Addis Ababa Map Area" 
        fill
        className="object-cover opacity-50 grayscale"
        unoptimized
      />
      <div className="relative z-10 flex flex-col items-center gap-2 rounded-xl bg-white/80 p-4 text-slate-700 shadow-sm backdrop-blur-sm">
        <MapPinIcon size={32} className="animate-pulse text-indigo-600" />
        <span className="text-sm font-bold">Loading Interactive Map...</span>
      </div>
    </div>
  )
});

function formatCurrency(val: string): string {
  const num = parseFloat(val);
  if (isNaN(num)) return 'ETB 0';
  return `ETB ${num.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function MapPageClient({ initialNoCoordsCount, subCities }: { initialNoCoordsCount: number; subCities: { id: string; name: string }[] }) {
  const locale = useLocale();
  const { filters, activeFilterCount } = useSearchFilters();
  const [isPending, startTransition] = useTransition();
  
  const [pins, setPins] = useState<MapPin[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  
  const [bounds, setBounds] = useState<{ sw: LatLng; ne: LatLng } | null>(null);
  
  // Mobile View Toggle
  const [viewMode, setViewMode] = useState<'map' | 'list'>('map');
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);

  // Debounced fetch
  useEffect(() => {
    if (!bounds) return;
    
    const timer = setTimeout(() => {
      setIsLoading(true);
      startTransition(async () => {
        try {
          const newPins = await fetchMapPins(bounds, filters);
          setPins(newPins);
        } catch (error) {
          console.error("Failed to fetch pins:", error);
        } finally {
          setIsLoading(false);
        }
      });
    }, 400);

    return () => clearTimeout(timer);
  }, [bounds, filters]);

  return (
    <div className="flex h-[calc(100vh-64px)] w-full flex-col overflow-hidden bg-slate-50">
      
      {/* Mobile Top Bar */}
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:hidden">
        <div className="flex rounded-lg bg-slate-100 p-1">
          <button
            onClick={() => setViewMode('list')}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${viewMode === 'list' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}
          >
            <ListIcon size={16} /> List
          </button>
          <button
            onClick={() => setViewMode('map')}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${viewMode === 'map' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}
          >
            <MapPinIcon size={16} /> Map
          </button>
        </div>
        
        <button
          onClick={() => setIsMobileFilterOpen(true)}
          className="relative flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm"
        >
          <Filter size={16} /> Filters
          {activeFilterCount > 0 && (
            <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 text-[9px] font-bold text-white">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>

      <div className="flex flex-1 overflow-hidden">
        
        {/* Left Panel: Desktop Sidebar + List */}
        <div className={`${viewMode === 'list' ? 'flex' : 'hidden'} w-full flex-col border-r border-slate-200 bg-white md:flex md:w-[40%] lg:w-[35%]`}>
          
          <div className="flex h-full flex-col overflow-hidden">
            <div className="border-b border-slate-100 p-4 pb-0 hidden md:block">
              <h1 className="text-lg font-bold text-slate-900 mb-2">Filters</h1>
              <div className="max-h-[30vh] overflow-y-auto pb-4">
                {/* We just render the filter sidebar here for desktop */}
                <FilterSidebar subCities={subCities} />
              </div>
            </div>
            
            <div className="flex-1 overflow-y-auto p-4">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-bold text-slate-900">
                  {pins.length} {pins.length === 1 ? 'Listing' : 'Listings'} in area
                </h2>
                {initialNoCoordsCount > 0 && (
                  <p className="text-xs text-slate-500">
                    + {initialNoCoordsCount} with no location
                  </p>
                )}
              </div>

              {pins.length === 0 && !isLoading ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
                    <MapPinIcon size={24} className="text-slate-400" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">No properties in this area</h3>
                  <p className="mt-1 text-xs text-slate-500">Try zooming out or panning to a different location.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-1 xl:grid-cols-2">
                  {pins.map((pin) => (
                    <Link href={`/listings/${pin.id}`} key={pin.id} className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 hover:border-indigo-300 hover:shadow-md transition-all">
                      <div className="relative aspect-video w-full bg-slate-100">
                        {pin.primary_image_url ? (
                          <Image 
                            src={getPublicImageUrl(pin.primary_image_url, 'card')} 
                            alt={pin.title} 
                            fill 
                            className="object-cover" 
                            sizes="(max-width: 768px) 100vw, 35vw" 
                            placeholder="blur"
                            blurDataURL={getPublicImageUrl(pin.primary_image_url, 'blur')}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-slate-400 text-xs">No Image</div>
                        )}
                        <div className="absolute top-2 left-2 flex gap-1">
                          {pin.is_boosted && <span className="rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white uppercase tracking-widest">Featured</span>}
                          {pin.listing_tier === 'tier_2_premium' && <span className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white uppercase tracking-widest">Premium</span>}
                        </div>
                        <div className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 backdrop-blur-sm">
                          <p className="text-sm font-bold text-white">{locale === 'am' ? 'ብር' : 'ETB'} {parseFloat(pin.price).toLocaleString('en-US')}</p>
                        </div>
                      </div>
                      <div className="p-3">
                        <h3 className="line-clamp-1 text-sm font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors">{pin.title}</h3>
                        <p className="mt-1 text-xs text-slate-500 uppercase tracking-widest">{pin.property_type}</p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Panel: Map */}
        <div className={`${viewMode === 'map' ? 'flex' : 'hidden'} relative w-full flex-1 md:flex`}>
          <ListingMap 
            pins={pins} 
            onBoundsChange={setBounds} 
            isLoading={isLoading || isPending} 
            locale={locale as 'en' | 'am'}
          />
        </div>
      </div>
      
      {/* Mobile Filter Sheet */}
      {isMobileFilterOpen && (
        <div className="fixed inset-0 z-[2000] flex flex-col bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 className="text-lg font-bold text-slate-900">Filters</h2>
            <button onClick={() => setIsMobileFilterOpen(false)} className="rounded-full p-2 text-slate-500 hover:bg-slate-100">
              <X size={20} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <FilterSidebar subCities={subCities} />
          </div>
          <div className="border-t border-slate-200 p-4">
            <button
              onClick={() => setIsMobileFilterOpen(false)}
              className="w-full rounded-xl bg-indigo-600 py-3.5 text-center font-bold text-white shadow-sm hover:bg-indigo-700"
            >
              Show Results
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
