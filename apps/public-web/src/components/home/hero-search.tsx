'use client';

import { useRouter } from 'next/navigation';
import { useState, useId } from 'react';
import { Search } from 'lucide-react';

// ============================================================================
// HERO SEARCH BLOCK — Full-featured search bar (Client Component)
// Fields: property_type · purpose · subcity · keyword
// ============================================================================

const PROPERTY_TYPES = [
  { value: '', label: 'All Types' },
  { value: 'house', label: 'House' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'condo', label: 'Condo' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'land', label: 'Land' },
];

const PURPOSES = [
  { value: '', label: 'Buy or Rent' },
  { value: 'sale', label: 'For Sale' },
  { value: 'rent', label: 'For Rent' },
];

// Addis Ababa sub-cities — static list for the hero (dynamic counts are on the browse grid)
const SUBCITIES = [
  { value: '', label: 'All Sub-cities' },
  { value: 'Bole', label: 'Bole' },
  { value: 'Yeka', label: 'Yeka' },
  { value: 'Kirkos', label: 'Kirkos' },
  { value: 'Lideta', label: 'Lideta' },
  { value: 'Arada', label: 'Arada' },
  { value: 'Gullele', label: 'Gullele' },
  { value: 'Kolfe Keranio', label: 'Kolfe Keranio' },
  { value: 'Nifas Silk Lafto', label: 'Nifas Silk Lafto' },
  { value: 'Akaki Kality', label: 'Akaki Kality' },
  { value: 'Lemi Kura', label: 'Lemi Kura' },
];

export function HeroSearchBlock() {
  const router = useRouter();
  const [propertyType, setPropertyType] = useState('');
  const [purpose, setPurpose] = useState('');
  const [subcity, setSubcity] = useState('');
  const [keyword, setKeyword] = useState('');
  const keywordId = useId();

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const params = new URLSearchParams();
    if (propertyType) params.set('property_type', propertyType);
    if (purpose) params.set('purpose', purpose);
    if (subcity) params.set('subcity', subcity);
    if (keyword.trim()) params.set('q', keyword.trim());
    router.push(`/listings?${params.toString()}`);
  }

  const selectClass =
    'h-full bg-transparent text-sm font-medium text-slate-700 focus:outline-none cursor-pointer appearance-none';

  return (
    <div className="flex flex-col items-center gap-5">
      {/* ── Search form ─────────────────────────────────────────────────── */}
      <form
        onSubmit={handleSearch}
        role="search"
        aria-label="Search property listings"
        className="w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-black/25"
      >
        {/* Top row — filter selects */}
        <div className="flex items-center border-b border-slate-100">
          {/* Property Type */}
          <div className="relative flex flex-1 items-center border-r border-slate-100 px-4 py-3.5">
            <label htmlFor="hero-type" className="sr-only">Property type</label>
            <select
              id="hero-type"
              value={propertyType}
              onChange={(e) => setPropertyType(e.target.value)}
              className={selectClass + ' w-full pr-6'}
            >
              {PROPERTY_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
            {/* Custom chevron */}
            <svg className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </div>

          {/* Purpose */}
          <div className="relative flex flex-1 items-center border-r border-slate-100 px-4 py-3.5">
            <label htmlFor="hero-purpose" className="sr-only">Purpose</label>
            <select
              id="hero-purpose"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              className={selectClass + ' w-full pr-6'}
            >
              {PURPOSES.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>
            <svg className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </div>

          {/* Sub-city */}
          <div className="relative flex flex-1 items-center px-4 py-3.5">
            <label htmlFor="hero-subcity" className="sr-only">Sub-city</label>
            <select
              id="hero-subcity"
              value={subcity}
              onChange={(e) => setSubcity(e.target.value)}
              className={selectClass + ' w-full pr-6'}
            >
              {SUBCITIES.map((sc) => (
                <option key={sc.value} value={sc.value}>{sc.label}</option>
              ))}
            </select>
            <svg className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>

        {/* Bottom row — keyword + submit */}
        <div className="flex items-center gap-0 p-2">
          <div className="flex flex-1 items-center gap-2 px-3">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-5 w-5 flex-shrink-0 text-indigo-500" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <path strokeLinecap="round" d="M21 21l-4.35-4.35" />
            </svg>
            <label htmlFor={keywordId} className="sr-only">Search keyword</label>
            <input
              id={keywordId}
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Keyword: area, project name, street…"
              className="flex-1 bg-transparent py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            id="hero-search-submit"
            className="flex items-center gap-2 rounded-xl bg-indigo-600 px-7 py-3 text-sm font-bold text-white shadow-sm transition-all hover:bg-indigo-700 active:scale-95"
          >
            <Search size={15} />
            <span className="hidden sm:inline">Search</span>
          </button>
        </div>
      </form>

      {/* ── Quick sub-city pills ─────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {['Bole', 'Kazanchis', 'CMC', 'Yeka', 'Arada', 'Kirkos'].map((area) => (
          <button
            key={area}
            type="button"
            onClick={() => router.push(`/listings?subcity=${area}`)}
            className="rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-medium text-white/80 backdrop-blur-sm transition-colors hover:bg-white/20 hover:text-white"
          >
            {area}
          </button>
        ))}
      </div>
    </div>
  );
}
