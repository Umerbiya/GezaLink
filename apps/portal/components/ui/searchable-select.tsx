'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, ChevronDown, Check, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SearchableSelectOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface SearchableSelectProps {
  value: string | null;
  onChange: (value: string | null, option: SearchableSelectOption | null) => void;
  /** Static, already-loaded options — filtered client-side as the user types. */
  options?: SearchableSelectOption[];
  /** Async search (e.g. a server action) — takes precedence over `options` when provided. */
  onSearch?: (query: string) => Promise<SearchableSelectOption[]>;
  /** Display label for the current `value` when it isn't present in `options` (async mode). */
  selectedLabel?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
}

// Lightweight dependency-free combobox — the repo has no cmdk/popover
// primitive installed, so this rolls its own filtered dropdown + outside-click
// handling rather than pulling in a new package for one field.
export function SearchableSelect({
  value, onChange, options, onSearch, selectedLabel, placeholder = 'Select…',
  searchPlaceholder = 'Type to search…', emptyText = 'No results.', disabled, className,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [asyncResults, setAsyncResults] = useState<SearchableSelectOption[]>([]);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  useEffect(() => {
    if (!onSearch || !open) return;
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await onSearch(query);
        if (!cancelled) setAsyncResults(res);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, open]);

  const filtered = useMemo(() => {
    if (onSearch) return asyncResults;
    const list = options ?? [];
    if (!query.trim()) return list;
    const q = query.toLowerCase();
    return list.filter((o) => o.label.toLowerCase().includes(q) || o.sublabel?.toLowerCase().includes(q));
  }, [options, onSearch, asyncResults, query]);

  const selectedOption = options?.find((o) => o.value === value);
  const displayLabel = selectedOption?.label ?? (value ? selectedLabel : undefined);

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex h-11 w-full items-center justify-between rounded-lg border border-border bg-background px-3 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50',
          !displayLabel && 'text-muted-foreground'
        )}
      >
        <span className="truncate">{displayLabel ?? placeholder}</span>
        <span className="flex items-center gap-1 shrink-0">
          {value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => { e.stopPropagation(); onChange(null, null); }}
              className="rounded-sm text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        </span>
      </button>

      {open && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            {loading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />}
          </div>
          <div className="max-h-56 overflow-y-auto p-1">
            {filtered.length === 0 && !loading ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">{emptyText}</p>
            ) : (
              filtered.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => { onChange(o.value, o); setOpen(false); setQuery(''); }}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-foreground">{o.label}</span>
                    {o.sublabel && <span className="block truncate text-xs text-muted-foreground">{o.sublabel}</span>}
                  </span>
                  {o.value === value && <Check className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
