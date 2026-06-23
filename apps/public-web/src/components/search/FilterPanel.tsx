'use client';

import React, { useState, useId, useCallback, useRef, useEffect } from 'react';
import {
  SlidersHorizontal, X, ChevronDown, ChevronUp,
  Home, Building2, Layers, Briefcase, TreePine,
  Car, Zap, Droplets, MoveVertical, ShieldCheck, Flower2,
} from 'lucide-react';
import { useSearchFilters } from '@kiraylink/ui-web/web/useSearchFilters';
import type { SearchPropertyType } from '@kiraylink/api/public/search';

// ============================================================================
// TYPES
// ============================================================================

interface SubCity { id: string; name: string; }

interface FilterPanelProps {
  subCities: SubCity[];
  /** In sidebar mode (desktop). When false = bottom sheet trigger button only */
  mode: 'sidebar' | 'sheet-trigger';
}

// ============================================================================
// CONSTANTS
// ============================================================================

const PROPERTY_TYPES: { value: SearchPropertyType; label: string; icon: React.ReactNode }[] = [
  { value: 'house',      label: 'House',      icon: <Home size={13} /> },
  { value: 'apartment',  label: 'Apartment',  icon: <Building2 size={13} /> },
  { value: 'condo',      label: 'Condo',      icon: <Layers size={13} /> },
  { value: 'commercial', label: 'Commercial', icon: <Briefcase size={13} /> },
  { value: 'land',       label: 'Land',       icon: <TreePine size={13} /> },
];

const AMENITY_OPTIONS = [
  { key: 'has_parking' as const,        label: 'Parking',         icon: <Car size={13} /> },
  { key: 'has_generator' as const,      label: 'Generator',       icon: <Zap size={13} /> },
  { key: 'has_water_tank' as const,     label: 'Water Tank',      icon: <Droplets size={13} /> },
  { key: 'has_elevator' as const,       label: 'Elevator',        icon: <MoveVertical size={13} /> },
  { key: 'has_security_guard' as const, label: 'Security Guard',  icon: <ShieldCheck size={13} /> },
  { key: 'has_balcony_terrace' as const,label: 'Balcony/Terrace', icon: <Flower2 size={13} /> },
];

const SORT_OPTIONS = [
  { value: 'newest',     label: 'Newest First' },
  { value: 'price_asc',  label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
  { value: 'relevance',  label: 'Most Relevant' },
] as const;

// ============================================================================
// CHIP BUTTON — reusable pill
// ============================================================================

function Chip({
  active, onClick, children, id,
}: {
  active: boolean; onClick: () => void; children: React.ReactNode; id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      onClick={onClick}
      className={`
        inline-flex items-center gap-1.5 rounded-full border px-3 py-2 min-h-[36px] text-xs font-semibold
        transition-all duration-150 select-none
        ${active
          ? 'border-indigo-500 bg-indigo-600 text-white shadow-sm shadow-indigo-500/30'
          : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700'
        }
      `}
    >
      {children}
    </button>
  );
}

// ============================================================================
// SECTION WRAPPER — collapsible
// ============================================================================

function FilterSection({
  title, children, defaultOpen = true, compact = false,
}: {
  title: string; children: React.ReactNode; defaultOpen?: boolean; compact?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (compact) {
    // In compact mode: always open, no collapse toggle, minimal padding
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{title}</span>
        <div>{children}</div>
      </div>
    );
  }
  return (
    <div className="border-b border-slate-100 py-4 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between text-left"
      >
        <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
          {title}
        </span>
        {open ? <ChevronUp size={14} className="text-slate-400" /> : <ChevronDown size={14} className="text-slate-400" />}
      </button>
      {open && <div className="mt-3">{children}</div>}
    </div>
  );
}

// ============================================================================
// PRICE INPUT — ETB formatted input
// ============================================================================

function PriceInput({
  id, label, value, onChange, placeholder,
}: {
  id: string; label: string; value: string; onChange: (v: string) => void; placeholder: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[11px] font-medium text-slate-500">{label}</label>
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-medium">ETB</span>
        <input
          id={id}
          type="number"
          min={0}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-10 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
        />
      </div>
    </div>
  );
}

// ============================================================================
// INNER FILTER FORM — shared between sidebar & bottom sheet
// ============================================================================

function FilterForm({ subCities, variant = 'default' }: { subCities: SubCity[]; variant?: 'default' | 'compact-grid' }) {
  const uid = useId();
  const { filters, updateFilters, resetFilters, activeFilterCount } = useSearchFilters();
  const compact = variant === 'compact-grid';

  // Local state for price / area inputs (commit on blur)
  const [minPrice, setMinPrice] = useState(filters.min_price?.toString() ?? '');
  const [maxPrice, setMaxPrice] = useState(filters.max_price?.toString() ?? '');
  const [minArea, setMinArea]   = useState(filters.min_area?.toString() ?? '');
  const [maxArea, setMaxArea]   = useState(filters.max_area?.toString() ?? '');

  // Sync local input state when URL filters change externally (e.g. "Clear all", browser back)
  useEffect(() => {
    setMinPrice(filters.min_price?.toString() ?? '');
    setMaxPrice(filters.max_price?.toString() ?? '');
    setMinArea(filters.min_area?.toString() ?? '');
    setMaxArea(filters.max_area?.toString() ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.min_price, filters.max_price, filters.min_area, filters.max_area]);

  const commitPrice = () => {
    updateFilters({
      min_price: minPrice ? parseInt(minPrice, 10) : undefined,
      max_price: maxPrice ? parseInt(maxPrice, 10) : undefined,
    });
  };

  const commitArea = () => {
    updateFilters({
      min_area: minArea ? parseInt(minArea, 10) : undefined,
      max_area: maxArea ? parseInt(maxArea, 10) : undefined,
    });
  };

  const togglePropertyType = useCallback((pt: SearchPropertyType) => {
    const current = filters.property_type ?? [];
    const next = current.includes(pt)
      ? current.filter((v: string) => v !== pt)
      : [...current, pt];
    updateFilters({ property_type: next.length ? next : undefined });
  }, [filters.property_type, updateFilters]);

  const isPremium = filters.tier === 'premium';
  const isFree    = filters.tier === 'free';

  // Compact grid: wrap all filter cells in a 2-column responsive grid
  const Wrapper = compact
    ? ({ children }: { children: React.ReactNode }) => (
        <div className="grid grid-cols-2 gap-x-3 gap-y-4">{children}</div>
      )
    : ({ children }: { children: React.ReactNode }) => (
        <div className="flex flex-col gap-0">{children}</div>
      );

  return (
    <div className="flex flex-col gap-0">
      {compact && activeFilterCount > 0 && (
        <div className="flex items-center justify-end pb-2">
          <button type="button" onClick={resetFilters} className="flex items-center gap-1 text-[11px] font-semibold text-rose-500 hover:text-rose-700 transition-colors">
            <X size={11} /> Clear all ({activeFilterCount})
          </button>
        </div>
      )}
      <Wrapper>

      {/* ── Clear all — only shown in default (non-compact) mode ────── */}
      {!compact && activeFilterCount > 0 && (
        <div className="flex items-center justify-between pb-3">
          <span className="text-xs text-slate-500">
            <span className="font-bold text-indigo-600">{activeFilterCount}</span> filter{activeFilterCount > 1 ? 's' : ''} active
          </span>
          <button type="button" onClick={resetFilters} className="flex items-center gap-1 text-xs font-semibold text-rose-500 hover:text-rose-700 transition-colors">
            <X size={12} /> Clear all
          </button>
        </div>
      )}

      {/* ── Sort ───────────────────────────────────────────────────── */}
      <FilterSection title="Sort By" compact={compact}>
        <select
          id={`${uid}-sort`}
          value={filters.sort ?? 'newest'}
          onChange={(e) => updateFilters({ sort: e.target.value as any })}
          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </FilterSection>

      {/* ── Purpose ────────────────────────────────────────────────── */}
      <FilterSection title="Purpose" compact={compact}>
        <div className="flex gap-2">
          {(['rent', 'sale'] as const).map((p) => (
            <button
              key={p}
              id={`${uid}-purpose-${p}`}
              type="button"
              onClick={() => updateFilters({ purpose: filters.purpose === p ? undefined : p })}
              className={`
                flex-1 rounded-lg border py-2 text-xs font-bold transition-all
                ${filters.purpose === p
                  ? p === 'rent'
                    ? 'border-indigo-500 bg-indigo-600 text-white'
                    : 'border-emerald-500 bg-emerald-600 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                }
              `}
            >
              {p === 'rent' ? '🏠 For Rent' : '🔑 For Sale'}
            </button>
          ))}
        </div>
      </FilterSection>

      {/* ── Property Type ───────────────────────────────────────────── */}
      <FilterSection title="Property Type" compact={compact}>
        <div className="flex flex-wrap gap-1.5">
          {PROPERTY_TYPES.map((pt) => (
            <Chip
              key={pt.value}
              id={`${uid}-pt-${pt.value}`}
              active={(filters.property_type ?? []).includes(pt.value)}
              onClick={() => togglePropertyType(pt.value)}
            >
              {pt.icon} {pt.label}
            </Chip>
          ))}
        </div>
      </FilterSection>

      {/* ── Sub-City ────────────────────────────────────────────────── */}
      <FilterSection title="Sub-City" compact={compact}>
        <select
          id={`${uid}-subcity`}
          value={filters.sub_city_id ?? ''}
          onChange={(e) => updateFilters({ sub_city_id: e.target.value || undefined })}
          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
        >
          <option value="">All Sub-Cities</option>
          {subCities.map((sc) => (
            <option key={sc.id} value={sc.id}>{sc.name}</option>
          ))}
        </select>
      </FilterSection>

      {/* ── Price Range ─────────────────────────────────────────────── */}
      <FilterSection title="Price Range (ETB)" compact={compact}>
        <div className="grid grid-cols-2 gap-2">
          <PriceInput
            id={`${uid}-min-price`}
            label="Min"
            value={minPrice}
            onChange={setMinPrice}
            placeholder={filters.purpose === 'sale' ? '100,000' : '1,000'}
          />
          <PriceInput
            id={`${uid}-max-price`}
            label="Max"
            value={maxPrice}
            onChange={setMaxPrice}
            placeholder={filters.purpose === 'sale' ? '50,000,000' : '500,000'}
          />
        </div>
        <button
          type="button"
          onClick={commitPrice}
          className="mt-2 w-full rounded-lg bg-slate-100 py-1.5 text-xs font-semibold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 transition-colors"
        >
          Apply Price Range
        </button>
        {/* Quick preset ranges */}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(filters.purpose === 'sale'
            ? [
                { label: 'Under 1M', min: undefined, max: 1_000_000 },
                { label: '1M–5M', min: 1_000_000, max: 5_000_000 },
                { label: '5M–20M', min: 5_000_000, max: 20_000_000 },
                { label: '20M+', min: 20_000_000, max: undefined },
              ]
            : [
                { label: 'Under 10K', min: undefined, max: 10_000 },
                { label: '10K–30K', min: 10_000, max: 30_000 },
                { label: '30K–80K', min: 30_000, max: 80_000 },
                { label: '80K+', min: 80_000, max: undefined },
              ]
          ).map((preset) => {
            const isActive =
              filters.min_price === preset.min && filters.max_price === preset.max;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setMinPrice(preset.min?.toString() ?? '');
                  setMaxPrice(preset.max?.toString() ?? '');
                  updateFilters({ min_price: preset.min, max_price: preset.max });
                }}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-all ${
                  isActive
                    ? 'border-indigo-500 bg-indigo-100 text-indigo-700'
                    : 'border-slate-200 text-slate-500 hover:border-indigo-300 hover:text-indigo-600'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </FilterSection>

      {/* ── Bedrooms ────────────────────────────────────────────────── */}
      <FilterSection title="Bedrooms" compact={compact}>
        <div className="flex flex-wrap gap-2">
          {[{ v: 1, l: '1' }, { v: 2, l: '2' }, { v: 3, l: '3' }, { v: 4, l: '4+' }].map(({ v, l }) => (
            <Chip
              key={v}
              id={`${uid}-beds-${v}`}
              active={filters.bedrooms === v}
              onClick={() => updateFilters({ bedrooms: filters.bedrooms === v ? undefined : v })}
            >
              {l} {l === '1' ? 'Bed' : 'Beds'}
            </Chip>
          ))}
          <Chip
            id={`${uid}-beds-studio`}
            active={filters.bedrooms === 0}
            onClick={() => updateFilters({ bedrooms: filters.bedrooms === 0 ? undefined : 0 })}
          >
            Studio
          </Chip>
        </div>
      </FilterSection>

      {/* ── Bathrooms ───────────────────────────────────────────────── */}
      <FilterSection title="Bathrooms" compact={compact}>
        <div className="flex flex-wrap gap-2">
          {[{ v: 1, l: '1' }, { v: 2, l: '2' }, { v: 3, l: '3+' }].map(({ v, l }) => (
            <Chip
              key={v}
              id={`${uid}-baths-${v}`}
              active={filters.bathrooms === v}
              onClick={() => updateFilters({ bathrooms: filters.bathrooms === v ? undefined : v })}
            >
              {l} {v === 1 ? 'Bath' : 'Baths'}
            </Chip>
          ))}
        </div>
      </FilterSection>

      {/* ── Area (sqm) ──────────────────────────────────────────────── */}
      <FilterSection title="Area (sqm)" defaultOpen={!compact} compact={compact}>
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${uid}-min-area`} className="text-[11px] font-medium text-slate-500">Min sqm</label>
            <input
              id={`${uid}-min-area`}
              type="number" min={0}
              value={minArea}
              onChange={(e) => setMinArea(e.target.value)}
              onBlur={commitArea}
              placeholder="e.g. 40"
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${uid}-max-area`} className="text-[11px] font-medium text-slate-500">Max sqm</label>
            <input
              id={`${uid}-max-area`}
              type="number" min={0}
              value={maxArea}
              onChange={(e) => setMaxArea(e.target.value)}
              onBlur={commitArea}
              placeholder="e.g. 300"
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
        </div>
      </FilterSection>

      {/* ── Amenities ───────────────────────────────────────────────── */}
      <FilterSection title="Amenities" defaultOpen={!compact} compact={compact}>
        <div className="grid grid-cols-2 gap-2">
          {AMENITY_OPTIONS.map(({ key, label, icon }) => {
            const isActive = !!filters[key];
            return (
              <button
                key={key}
                id={`${uid}-${key}`}
                type="button"
                onClick={() => updateFilters({ [key]: isActive ? undefined : true })}
                className={`
                  flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-all
                  ${isActive
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-200 hover:bg-slate-50'
                  }
                `}
              >
                <span className={isActive ? 'text-indigo-500' : 'text-slate-400'}>{icon}</span>
                {label}
              </button>
            );
          })}
        </div>
      </FilterSection>

      {/* ── Furnished ───────────────────────────────────────────────── */}
      <FilterSection title="Furnished" compact={compact}>
        <button
          id={`${uid}-furnished`}
          type="button"
          onClick={() => updateFilters({ is_furnished: filters.is_furnished ? undefined : true })}
          className={`
            flex w-full items-center justify-between rounded-lg border px-4 py-2.5 text-xs font-semibold transition-all
            ${filters.is_furnished
              ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }
          `}
        >
          <span>Furnished Only</span>
          <div className={`h-4 w-8 rounded-full transition-colors ${filters.is_furnished ? 'bg-indigo-500' : 'bg-slate-200'} relative`}>
            <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${filters.is_furnished ? 'translate-x-4' : 'translate-x-0.5'}`} />
          </div>
        </button>
      </FilterSection>

      {/* ── Listing Tier ────────────────────────────────────────────── */}
      <FilterSection title="Listing Type" defaultOpen={!compact} compact={compact}>
        <div className="flex gap-2">
          <button
            id={`${uid}-tier-free`}
            type="button"
            onClick={() => updateFilters({ tier: isFree ? undefined : 'free' })}
            className={`flex-1 rounded-lg border py-2 text-xs font-bold transition-all ${
              isFree ? 'border-slate-700 bg-slate-800 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            Free Listings
          </button>
          <button
            id={`${uid}-tier-premium`}
            type="button"
            onClick={() => updateFilters({ tier: isPremium ? undefined : 'premium' })}
            className={`flex-1 rounded-lg border py-2 text-xs font-bold transition-all ${
              isPremium ? 'border-amber-500 bg-amber-500 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-amber-50'
            }`}
          >
            ⭐ Premium Only
          </button>
        </div>
      </FilterSection>
      </Wrapper>
    </div>
  );
}

// ============================================================================
// DESKTOP SIDEBAR
// ============================================================================

export function FilterSidebar({ subCities }: { subCities: SubCity[] }) {
  return (
    <aside className="hidden lg:block w-64 xl:w-72 flex-shrink-0">
      <div className="sticky top-[4.5rem] max-h-[calc(100vh-5rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <SlidersHorizontal size={15} className="text-indigo-500" />
          <h2 className="text-sm font-bold text-slate-800">Filters</h2>
        </div>
        <FilterForm subCities={subCities} />
      </div>
    </aside>
  );
}

/**
 * Compact 2-column grid variant for use inside the narrow map page sidebar.
 * All sections are always-open and laid out in a 2-col grid to minimise height.
 */
export function CompactFilterSidebar({ subCities }: { subCities: SubCity[] }) {
  return <FilterForm subCities={subCities} variant="compact-grid" />;
}

// ============================================================================
// MOBILE BOTTOM SHEET
// ============================================================================

export function MobileFilterSheet({ subCities }: { subCities: SubCity[] }) {
  const [open, setOpen] = useState(false);
  const { activeFilterCount } = useSearchFilters();
  const sheetRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    function handle(e: MouseEvent) {
      if (sheetRef.current && !sheetRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [open]);

  // Prevent body scroll when open
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  // Focus Trap & Restore
  useEffect(() => {
    if (open) {
      const focusableElements = sheetRef.current?.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusableElements && focusableElements.length > 0) {
        // Focus first element, e.g. close button
        (focusableElements[0] as HTMLElement).focus();
      }

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setOpen(false);
          triggerRef.current?.focus();
        }
        if (e.key === 'Tab') {
          if (!focusableElements || focusableElements.length === 0) return;
          const firstElement = focusableElements[0] as HTMLElement;
          const lastElement = focusableElements[focusableElements.length - 1] as HTMLElement;
          if (e.shiftKey) {
            if (document.activeElement === firstElement) {
              e.preventDefault();
              lastElement.focus();
            }
          } else {
            if (document.activeElement === lastElement) {
              e.preventDefault();
              firstElement.focus();
            }
          }
        }
      };
      document.addEventListener('keydown', handleKeyDown);
      return () => document.removeEventListener('keydown', handleKeyDown);
    } else {
      // Focus restored to trigger button on close
      triggerRef.current?.focus();
    }
  }, [open]);

  return (
    <>
      {/* Trigger button */}
      <button
        ref={triggerRef}
        id="mobile-filter-trigger"
        type="button"
        onClick={() => setOpen(true)}
        className={`
          flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold shadow-sm transition-all
          ${activeFilterCount > 0
            ? 'border-indigo-500 bg-indigo-600 text-white'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }
        `}
      >
        <SlidersHorizontal size={15} />
        Filters
        {activeFilterCount > 0 && (
          <span className="ml-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-bold text-indigo-600">
            {activeFilterCount}
          </span>
        )}
      </button>

      {/* Backdrop */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm"
          aria-hidden="true"
        />
      )}

      {/* Sheet */}
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search Filters"
        className={`
          fixed bottom-0 left-0 right-0 z-50 rounded-t-2xl bg-white shadow-2xl
          transition-transform duration-300 ease-out
          ${open ? 'translate-y-0' : 'translate-y-full'}
        `}
        style={{ maxHeight: '85dvh' }}
      >
        {/* Handle */}
        <div className="flex justify-center pt-3 pb-1">
          <div className="h-1 w-10 rounded-full bg-slate-200" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={15} className="text-indigo-500" />
            <h2 className="text-sm font-bold text-slate-800">Filters</h2>
          </div>
          <button
            type="button"
            aria-label="Close filters"
            onClick={() => { setOpen(false); triggerRef.current?.focus(); }}
            className="flex h-11 w-11 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable content */}
        <div className="overflow-y-auto px-5 pb-24" style={{ maxHeight: 'calc(85dvh - 4rem)' }}>
          <FilterForm subCities={subCities} />
        </div>

        {/* Done button */}
        <div className="absolute bottom-0 left-0 right-0 border-t border-slate-100 bg-white px-5 py-4">
          <button
            type="button"
            onClick={() => { setOpen(false); triggerRef.current?.focus(); }}
            className="w-full rounded-xl bg-indigo-600 py-3 text-sm font-bold text-white shadow-sm shadow-indigo-500/30 hover:bg-indigo-700 transition-colors"
          >
            Show Results
          </button>
        </div>
      </div>
    </>
  );
}
