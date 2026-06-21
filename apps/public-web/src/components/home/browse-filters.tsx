import Link from 'next/link';
import type { SubCityCount } from '@/src/lib/public-types';

// ============================================================================
// PROPERTY TYPE QUICK FILTER CHIPS — inline SVGs, no icon font
// ============================================================================

interface PropertyTypeChip {
  label: string;
  value: string;
  icon: React.ReactNode;
}

const PROPERTY_TYPES: PropertyTypeChip[] = [
  {
    label: 'House',
    value: 'house',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-7 w-7" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 9.75L12 3l9 6.75V21H3V9.75z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 21V12h6v9" />
      </svg>
    ),
  },
  {
    label: 'Apartment',
    value: 'apartment',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-7 w-7" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="1" strokeLinecap="round" />
        <path strokeLinecap="round" d="M3 9h18M3 15h18M9 3v18M15 3v18" />
      </svg>
    ),
  },
  {
    label: 'Condo',
    value: 'condo',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-7 w-7" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 21V8l8-5 8 5v13" />
        <rect x="9" y="13" width="6" height="8" rx="0.5" />
        <rect x="6" y="10" width="3" height="3" rx="0.5" />
        <rect x="15" y="10" width="3" height="3" rx="0.5" />
      </svg>
    ),
  },
  {
    label: 'Commercial',
    value: 'commercial',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-7 w-7" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2 21h20M4 21V7l8-4 8 4v14" />
        <path strokeLinecap="round" d="M9 21V13h6v8M9 9h2M13 9h2M9 12h2M13 12h2" />
      </svg>
    ),
  },
  {
    label: 'Land',
    value: 'land',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-7 w-7" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 17l4-6 4 4 3-5 4 7H3z" />
        <path strokeLinecap="round" d="M3 21h18" />
        <circle cx="18" cy="6" r="2" />
      </svg>
    ),
  },
];

export function PropertyTypeFilterRow() {
  return (
    <section aria-labelledby="browse-by-type-heading">
      <h2 id="browse-by-type-heading" className="mb-6 text-xl font-extrabold tracking-tight text-slate-900">
        Browse by Property Type
      </h2>
      <div className="flex flex-wrap gap-3">
        {PROPERTY_TYPES.map((type) => (
          <Link
            key={type.value}
            href={`/listings?property_type=${type.value}`}
            id={`filter-type-${type.value}`}
            className="group flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-indigo-50 hover:shadow-md hover:shadow-indigo-100/50"
          >
            <span className="text-slate-500 transition-colors group-hover:text-indigo-600">{type.icon}</span>
            <span className="text-sm font-bold text-slate-700 group-hover:text-indigo-700">{type.label}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

// ============================================================================
// SUB-CITY GRID — dynamic counts from DB
// ============================================================================

export function SubCityGrid({ subCities }: { subCities: SubCityCount[] }) {
  const withListings = subCities.filter((sc) => sc.listing_count > 0);
  if (withListings.length === 0) return null;

  return (
    <section aria-labelledby="browse-subcity-heading">
      <h2 id="browse-subcity-heading" className="mb-6 text-xl font-extrabold tracking-tight text-slate-900">
        Browse by Sub-city
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {withListings.slice(0, 10).map((sc) => (
          <Link
            key={sc.id}
            href={`/listings?subcity=${sc.id}`}
            id={`filter-subcity-${sc.id}`}
            className="group flex flex-col items-start gap-1.5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-indigo-50 hover:shadow-md"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-600 group-hover:text-white">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-5 w-5" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 21s-7-6.5-7-11a7 7 0 0114 0c0 4.5-7 11-7 11z" />
                <circle cx="12" cy="10" r="2" />
              </svg>
            </div>
            <p className="text-sm font-bold text-slate-900 group-hover:text-indigo-700">{sc.name}</p>
            <p className="text-xs text-slate-400">
              {sc.listing_count.toLocaleString()} listing{sc.listing_count !== 1 ? 's' : ''}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}
