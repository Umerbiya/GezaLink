'use client';

import { useState, useEffect, useRef } from 'react';
import { Search, MapPin, Building2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { searchAutocompleteAction } from '../../actions/search';
import Link from 'next/link';

type AutocompleteResult = Awaited<ReturnType<typeof searchAutocompleteAction>>;

export function NavbarSearchBar() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AutocompleteResult>({ listings: [], subCities: [] });
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults({ listings: [], subCities: [] });
      setIsOpen(false);
      return;
    }

    const delayDebounceFn = setTimeout(async () => {
      setIsLoading(true);
      try {
        const data = await searchAutocompleteAction(query);
        setResults(data);
        setIsOpen(data.listings.length > 0 || data.subCities.length > 0);
      } catch (e) {
        console.error(e);
      } finally {
        setIsLoading(false);
      }
    }, 200);

    return () => clearTimeout(delayDebounceFn);
  }, [query]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setIsOpen(false);
    router.push(`/listings?q=${encodeURIComponent(query.trim())}`);
  };

  return (
    <div className="relative w-full max-w-sm ml-6 hidden lg:block" ref={wrapperRef}>
      <form onSubmit={handleSubmit} className="relative flex items-center">
        <Search size={16} className="absolute left-3 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            if (results.listings.length > 0 || results.subCities.length > 0) setIsOpen(true);
          }}
          placeholder="Search areas, buildings, keywords..."
          className="w-full rounded-full border border-slate-200 bg-slate-50 py-2 pl-9 pr-4 text-sm outline-none transition-all focus:border-indigo-500 focus:bg-white focus:ring-1 focus:ring-indigo-500"
        />
      </form>

      {isOpen && (
        <div className="absolute top-full mt-2 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl z-50">
          {results.subCities.length > 0 && (
            <div className="p-2">
              <h3 className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">Locations</h3>
              {results.subCities.map((subCity) => (
                <button
                  key={subCity.id}
                  onClick={() => {
                    setIsOpen(false);
                    router.push(`/listings?subcity=${subCity.id}`);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 hover:text-indigo-600"
                >
                  <MapPin size={14} className="text-slate-400" />
                  {subCity.name}
                </button>
              ))}
            </div>
          )}

          {results.subCities.length > 0 && results.listings.length > 0 && (
            <div className="border-t border-slate-100" />
          )}

          {results.listings.length > 0 && (
            <div className="p-2">
              <h3 className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">Properties</h3>
              {results.listings.map((listing) => (
                <Link
                  key={listing.id}
                  href={`/listings/${listing.id}`}
                  onClick={() => setIsOpen(false)}
                  className="flex items-center gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-slate-50"
                >
                  <Building2 size={16} className="text-indigo-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">{listing.title}</p>
                    <p className="truncate text-xs text-slate-500">{listing.sub_city.name}</p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
