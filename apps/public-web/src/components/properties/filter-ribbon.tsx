'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useTransition, useState, useId } from 'react';
import {
  Search,
  Heart,
  ChevronDown,
  List,
  Map as MapIcon,
  SlidersHorizontal,
} from 'lucide-react';

// ============================================================================
// CONSTANTS
// ============================================================================

const CATEGORIES = [
  { value: 'real_estate', label: 'Real Estate' },
  { value: 'vehicle', label: 'Vehicles' },
] as const;

type CategoryValue = (typeof CATEGORIES)[number]['value'];

const SUB_CITIES = [
  { value: '', label: 'Any Location' },
  { value: 'bole', label: 'Bole' },
  { value: 'yeka', label: 'Yeka' },
  { value: 'kirkos', label: 'Kirkos' },
  { value: 'lideta', label: 'Lideta' },
  { value: 'nifas_silk_lafto', label: 'Nifas Silk Lafto' },
  { value: 'kolfe_keranio', label: 'Kolfe Keranio' },
  { value: 'gullele', label: 'Gullele' },
  { value: 'arada', label: 'Arada' },
  { value: 'akaki_kality', label: 'Akaki Kality' },
  { value: 'lemi_kura', label: 'Lemi Kura' },
] as const;

type SubCityValue = (typeof SUB_CITIES)[number]['value'];

const PRICE_RANGES = [
  { value: '', label: 'Any Price' },
  { value: '0,500000', label: 'Under ETB 500K' },
  { value: '500000,1500000', label: 'ETB 500K – 1.5M' },
  { value: '1500000,3000000', label: 'ETB 1.5M – 3M' },
  { value: '3000000,6000000', label: 'ETB 3M – 6M' },
  { value: '6000000,', label: 'Above ETB 6M' },
] as const;

type PriceRangeValue = (typeof PRICE_RANGES)[number]['value'];

const ROOMS = [
  { value: '', label: 'Any Beds' },
  { value: '1', label: '1+ Beds' },
  { value: '2', label: '2+ Beds' },
  { value: '3', label: '3+ Beds' },
  { value: '4', label: '4+ Beds' },
] as const;

type RoomValue = (typeof ROOMS)[number]['value'];

// ============================================================================
// INLINE SELECT WIDGET (PILL STYLE)
// ============================================================================

interface SelectWidgetProps<T extends string> {
  id: string;
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: ReadonlyArray<{ value: T; label: string }>;
  active?: boolean;
}

function SelectWidget<T extends string>({
  id,
  label,
  value,
  onChange,
  options,
  active = false,
}: SelectWidgetProps<T>) {
  return (
    <div className="relative flex-shrink-0 group">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className={`
          h-10 appearance-none rounded-full border pl-4 pr-9 text-sm font-semibold
          transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500/40 cursor-pointer
          ${
            active
              ? 'border-indigo-600 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-400'
          }
        `}
      >
        <option value="" disabled hidden>{label}</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={14}
        className={`pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 transition-transform group-hover:translate-y-[-40%] ${active ? 'text-indigo-600' : 'text-slate-500'}`}
      />
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function FilterRibbon({ currentView }: { currentView: 'list' | 'map' }) {
  const router = useRouter();
  const rawParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  // ── Controlled state (mirrors current URL params) ──────────────────────────
  const [query, setQuery] = useState(rawParams.get('q') ?? '');

  const [category, setCategory] = useState<CategoryValue>(
    (rawParams.get('category') as CategoryValue | null) ?? 'real_estate'
  );
  const [subCity, setSubCity] = useState<SubCityValue>(
    (rawParams.get('sub_city') as SubCityValue | null) ?? ''
  );
  const [priceRange, setPriceRange] = useState<PriceRangeValue>(
    ((): PriceRangeValue => {
      const min = rawParams.get('min_price') ?? '';
      const max = rawParams.get('max_price') ?? '';
      if (!min && !max) return '';
      return `${min},${max}` as PriceRangeValue;
    })()
  );
  const [rooms, setRooms] = useState<RoomValue>(
    (rawParams.get('rooms') as RoomValue | null) ?? ''
  );

  const baseId = useId();

  // ── Push filters to URL (native router transition) ─────────────────────────
  const commit = useCallback(
    (overrides: {
      q?: string;
      category?: CategoryValue;
      subCity?: SubCityValue;
      priceRange?: PriceRangeValue;
      rooms?: RoomValue;
      view?: 'list' | 'map';
    }) => {
      const effectiveQuery = overrides.q ?? query;
      const effectiveCategory = overrides.category ?? category;
      const effectiveSubCity = overrides.subCity ?? subCity;
      const effectivePriceRange = overrides.priceRange ?? priceRange;
      const effectiveRooms = overrides.rooms ?? rooms;
      const effectiveView = overrides.view ?? currentView;

      const params = new URLSearchParams();

      if (effectiveQuery) params.set('q', effectiveQuery);
      if (effectiveCategory !== 'real_estate') params.set('category', effectiveCategory);
      if (effectiveSubCity) params.set('sub_city', effectiveSubCity);
      if (effectivePriceRange) {
        const [min, max] = effectivePriceRange.split(',');
        if (min) params.set('min_price', min);
        if (max) params.set('max_price', max);
      }
      if (effectiveRooms) params.set('rooms', effectiveRooms);
      if (effectiveView === 'map') params.set('view', 'map'); // list is default, omit from url if so

      startTransition(() => {
        router.push(`/properties?${params.toString()}`);
      });
    },
    [query, category, subCity, priceRange, rooms, currentView, router]
  );

  // ── Per-control handlers that immediately commit ──────────────────────────

  function handleCategoryChange(v: CategoryValue) {
    setCategory(v);
    commit({ category: v });
  }
  function handleSubCityChange(v: SubCityValue) {
    setSubCity(v);
    commit({ subCity: v });
  }
  function handlePriceChange(v: PriceRangeValue) {
    setPriceRange(v);
    commit({ priceRange: v });
  }
  function handleRoomsChange(v: RoomValue) {
    setRooms(v);
    commit({ rooms: v });
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    commit({});
  }

  function toggleView(view: 'list' | 'map') {
    commit({ view });
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div
      className="sticky top-16 z-30 border-b border-slate-200 bg-white px-4 py-3 shadow-sm md:px-6"
      role="search"
      aria-label="Advanced listing filters"
    >
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        
        {/* ── LEFT ROW: SEARCH & PILLS ─────────────────────────────────── */}
        <div className="flex flex-1 flex-wrap items-center gap-3">
          
          <form
            onSubmit={handleSearchSubmit}
            className="flex items-center gap-2"
          >
            {/* Omnibox Search input */}
            <div className="relative w-[280px]">
              <Search
                size={16}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500"
              />
              <input
                id={`${baseId}-search`}
                type="search"
                placeholder="City, Neighborhood, or ID"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-10 w-full rounded-full border border-slate-300 bg-white pl-10 pr-4 text-sm font-medium text-slate-900 placeholder:text-slate-500 hover:border-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all"
              />
            </div>

            {/* Save Search Button */}
            <button
              type="button"
              className="flex h-10 items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <Heart size={15} />
              <span className="hidden sm:inline">Save Search</span>
            </button>
          </form>

          {/* Divider */}
          <div className="hidden h-6 w-px bg-slate-300 lg:block mx-1"></div>

          {/* Dropdown Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <SelectWidget
              id={`${baseId}-category`}
              label="Category"
              value={category}
              onChange={handleCategoryChange}
              options={CATEGORIES}
              active={category !== 'real_estate'}
            />
            <SelectWidget
              id={`${baseId}-price`}
              label="Price"
              value={priceRange}
              onChange={handlePriceChange}
              options={PRICE_RANGES}
              active={priceRange !== ''}
            />
            <SelectWidget
              id={`${baseId}-rooms`}
              label="Rooms/Beds"
              value={rooms}
              onChange={handleRoomsChange}
              options={ROOMS}
              active={rooms !== ''}
            />
            <SelectWidget
              id={`${baseId}-subcity`}
              label="Sub-City"
              value={subCity}
              onChange={handleSubCityChange}
              options={SUB_CITIES}
              active={subCity !== ''}
            />

            {/* Advanced Filters Trigger */}
            <button
              type="button"
              className="flex h-10 items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <SlidersHorizontal size={15} />
              <span>More</span>
            </button>
          </div>
        </div>

        {/* ── RIGHT ROW: LIST / MAP TOGGLE ──────────────────────────────── */}
        <div className="flex shrink-0 items-center justify-end">
          <div className="flex rounded-full border border-slate-300 bg-white p-1 shadow-sm">
            <button
              onClick={() => toggleView('list')}
              disabled={isPending}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold transition-all ${
                currentView === 'list'
                  ? 'bg-slate-800 text-white shadow'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List size={16} />
              List
            </button>
            <button
              onClick={() => toggleView('map')}
              disabled={isPending}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold transition-all ${
                currentView === 'map'
                  ? 'bg-slate-800 text-white shadow'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon size={16} />
              Map
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
