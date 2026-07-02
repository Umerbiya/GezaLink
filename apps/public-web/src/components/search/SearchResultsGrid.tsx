'use client';

import React, { useId, useState } from 'react';
import { Search, X, LayoutGrid, List as ListIcon, AlertCircle } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useSearchFilters } from '@kiraylink/ui-web/web/useSearchFilters';
import { SearchListingCard, SearchListingListCard } from './SearchListingCard';
import type { SearchListingResult } from '@kiraylink/api/public/search';

// ============================================================================
// VIEW TOGGLE
// ============================================================================

function ViewToggle({
  view, onChange,
}: {
  view: 'grid' | 'list';
  onChange: (v: 'grid' | 'list') => void;
}) {
  return (
    <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
      <button
        id="view-toggle-grid"
        type="button"
        onClick={() => onChange('grid')}
        aria-pressed={view === 'grid'}
        className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all ${
          view === 'grid'
            ? 'bg-zinc-900 text-white shadow'
            : 'text-slate-500 hover:text-slate-800'
        }`}
      >
        <LayoutGrid size={14} /> Grid
      </button>
      <button
        id="view-toggle-list"
        type="button"
        onClick={() => onChange('list')}
        aria-pressed={view === 'list'}
        className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all ${
          view === 'list'
            ? 'bg-zinc-900 text-white shadow'
            : 'text-slate-500 hover:text-slate-800'
        }`}
      >
        <ListIcon size={14} /> List
      </button>
    </div>
  );
}

// ============================================================================
// SEARCH TOP BAR
// ============================================================================

function SearchTopBar({
  total, shown, view, onViewChange,
}: {
  total: number; shown: number;
  view: 'grid' | 'list'; onViewChange: (v: 'grid' | 'list') => void;
}) {
  const uid = useId();
  const { filters, updateFilters, isPending } = useSearchFilters();
  const [localQ, setLocalQ] = React.useState(filters.q ?? '');

  // Resync local search box value when filters.q changes externally (clear, back nav).
  // Adjusted during render (not an effect) to avoid a cascading-render lint violation.
  const [prevQ, setPrevQ] = React.useState(filters.q);
  if (filters.q !== prevQ) {
    setPrevQ(filters.q);
    setLocalQ(filters.q ?? '');
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    updateFilters({ q: localQ || undefined });
  }

  function clearQuery() {
    setLocalQ('');
    updateFilters({ q: undefined });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {/* Search input */}
      <form onSubmit={handleSearch} className="flex items-center gap-2">
        <div className="relative w-full max-w-xs sm:w-72">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            id={`${uid}-search-q`}
            type="search"
            placeholder="Search by title or keyword…"
            value={localQ}
            onChange={(e) => setLocalQ(e.target.value)}
            className="h-11 w-full rounded-full border border-slate-200 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 hover:border-slate-300 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-500/20 transition-all"
          />
          {localQ && (
            <button
              type="button"
              onClick={clearQuery}
              aria-label="Clear search"
              className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center text-slate-400 hover:text-slate-700"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={isPending}
          className="hidden sm:flex h-10 items-center gap-1.5 rounded-full bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 transition-colors"
        >
          {isPending ? 'Searching…' : 'Search'}
        </button>
      </form>

      {/* Right: count + view toggle */}
      <div className="flex items-center gap-3 ml-auto">
        <p className="hidden sm:block text-sm text-slate-500">
          {isPending ? (
            <span role="status" aria-busy="true" className="inline-block h-4 w-36 animate-pulse rounded bg-slate-200" />
          ) : (
            <span aria-live="polite">
              Showing{' '}
              <span className="font-semibold text-slate-800">{shown}</span>
              {' '}of{' '}
              <span className="font-semibold text-slate-800">{total.toLocaleString()}</span>
              {' '}listing{total !== 1 ? 's' : ''}
            </span>
          )}
        </p>
        <ViewToggle view={view} onChange={onViewChange} />
      </div>
    </div>
  );
}

// ============================================================================
// EMPTY STATE
// ============================================================================

function EmptyState({ hasFilters }: { hasFilters: boolean }) {
  const { resetFilters } = useSearchFilters();

  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white py-20 text-center px-6">
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-slate-100">
        <AlertCircle size={28} className="text-slate-300" />
      </div>
      <h3 className="text-base font-bold text-slate-800">No listings found</h3>
      <p className="mt-1.5 max-w-xs text-sm text-slate-500">
        {hasFilters
          ? 'Try adjusting your filters — we may have something close.'
          : 'There are currently no active listings. Check back soon!'}
      </p>
      {hasFilters && (
        <button
          type="button"
          onClick={resetFilters}
          className="mt-5 rounded-full border border-slate-200 bg-white px-5 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition-colors"
        >
          Clear All Filters
        </button>
      )}

      {/* Lead capture CTA — Phase 7 */}
      <div className="mt-8 w-full max-w-sm rounded-xl border border-zinc-200 bg-zinc-50 px-6 py-5 text-left">
        <p className="text-sm font-semibold text-zinc-900">
          Can&apos;t find what you&apos;re looking for?
        </p>
        <p className="mt-1 text-xs text-zinc-600">
          Submit a property requirement and our team will match you with the right listing.
        </p>
        <Link
          href="/submit-requirement"
          id="empty-state-requirement-cta"
          className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 transition-colors"
        >
          Submit a Requirement →
        </Link>
      </div>
    </div>
  );
}

// ============================================================================
// LOAD MORE — uses URL params (SSR-safe, no window.location)
// ============================================================================

function LoadMoreButton({
  nextCursor, total, shown,
}: {
  nextCursor: string | null; total: number; shown: number;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  if (!nextCursor) return null;

  const remaining = total - shown;
  const next = new URLSearchParams(searchParams.toString());
  next.set('cursor', nextCursor);

  return (
    <div className="mt-10 flex flex-col items-center gap-2">
      <Link
        href={`${pathname}?${next.toString()}`}
        id="load-more-listings"
        scroll={false}
        className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-6 py-3 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 hover:border-slate-300 transition-all"
      >
        Load {Math.min(remaining, 24)} more listings
      </Link>
      <p className="text-xs text-slate-400">{remaining} remaining</p>
    </div>
  );
}

// ============================================================================
// DEMOTED WARNING BANNER
// ============================================================================

function DemotedBanner() {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      <AlertCircle size={15} className="mt-0.5 flex-shrink-0 text-amber-500" />
      <span>
        Some listings below are <strong>pending renewal</strong> by their owners and may no longer be available.
      </span>
    </div>
  );
}

// ============================================================================
// MAIN RESULTS GRID — owns view state, shares with SearchTopBar
// ============================================================================

interface SearchResultsGridProps {
  items: SearchListingResult[];
  total: number;
  nextCursor: string | null;
  hadDemoted: boolean;
}

export function SearchResultsGrid({
  items, total, nextCursor, hadDemoted,
}: SearchResultsGridProps) {
  const { activeFilterCount } = useSearchFilters();
  const [view, setView] = useState<'grid' | 'list'>('grid');

  return (
    <div className="flex flex-col gap-5">
      {/* Top bar — passes view state down */}
      <SearchTopBar
        total={total}
        shown={items.length}
        view={view}
        onViewChange={setView}
      />

      {/* Demoted warning */}
      {hadDemoted && items.length > 0 && <DemotedBanner />}

      {/* Results */}
      {items.length === 0 ? (
        <EmptyState hasFilters={activeFilterCount > 0} />
      ) : view === 'grid' ? (
        <div className="grid grid-cols-2 gap-4 sm:gap-5 lg:grid-cols-3">
          {items.map((listing) => (
            <SearchListingCard key={listing.id} listing={listing} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {items.map((listing) => (
            <SearchListingListCard key={listing.id} listing={listing} />
          ))}
        </div>
      )}

      {/* Cursor pagination */}
      {items.length > 0 && (
        <LoadMoreButton nextCursor={nextCursor} total={total} shown={items.length} />
      )}
    </div>
  );
}
