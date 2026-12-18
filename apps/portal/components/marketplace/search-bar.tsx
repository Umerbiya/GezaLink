'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Command as CommandPrimitive } from 'cmdk';
import { Clock, Home, Loader2, MapPin, Search } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { SEARCH_SUGGEST_ENABLED, SUGGEST_MIN_CHARS, useSearchSuggestions } from '@/lib/search-suggest';
import { useRecentSearchesStore } from '@/stores/recent-searches';
import { RotatingHint, type SearchHint } from '@/components/marketplace/rotating-hint';
import { cn } from '@/lib/utils';
import type { SearchPurpose } from '@/lib/marketplace-types';

const SEARCH_ITEM = '__search__';
const itemClass =
  'flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-3 text-sm text-foreground data-[selected=true]:bg-muted [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground';
const headingClass =
  '**:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground';

/**
 * Free-text search. Merges `q` into the current filter set and navigates to `/listings`,
 * preserving any active filters. Locale-aware via the i18n router.
 *
 * With `NEXT_PUBLIC_SEARCH_SUGGEST` on, the input is a combobox: typing offers matching areas
 * (which set the sub-city filter), a few listings (which open the detail page) and, on focus with
 * an empty box, recent searches. The first row is always "Search for …", so Enter submits the
 * typed text rather than silently picking the top suggestion. With the flag off it is a plain
 * field that submits.
 *
 * Remounted on every change of `?q`, so Back/Forward and links from elsewhere never leave stale text.
 *
 * With `hints` (the home hero), an empty box shows rotating examples over the input instead of its
 * placeholder (`RotatingHint`): paused while the box has focus, gone for good once the user types,
 * when the static placeholder takes over again. Screen readers only ever get the static one.
 */
export function SearchBar(props: SearchBarProps) {
  const q = useSearchParams().get('q') ?? '';
  return <SearchBarField key={q} initial={q} {...props} />;
}

interface SearchBarProps {
  /** Overrides the default translated placeholder (the home hero passes its own). */
  placeholder?: string;
  className?: string;
  /** `lg` for hero placements; `md` for toolbars. */
  size?: 'md' | 'lg';
  /** Applied on top of the URL filters: the hero's Buy/Rent tabs live outside the URL. */
  purpose?: SearchPurpose;
  /** Example searches rotated over the empty box (the home hero). The static `placeholder` stays for assistive tech. */
  hints?: readonly SearchHint[];
}

function SearchBarField({ initial, placeholder, className, size = 'md', purpose, hints }: SearchBarProps & { initial: string }) {
  const t = useTranslations('listings');
  const router = useRouter();
  const searchParams = useSearchParams();
  const wrapper = useRef<HTMLDivElement>(null);
  // Has the user moved through the list with the arrow keys? Until they do, Enter submits the text.
  const navigated = useRef(false);
  const [value, setValue] = useState(initial);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  // Once anything is typed the examples stop for the life of this box (it remounts on a new `?q`).
  const [typed, setTyped] = useState(initial !== '');

  const recent = useRecentSearchesStore((s) => s.terms);
  const recordRecent = useRecentSearchesStore((s) => s.record);
  const { data, pending } = useSearchSuggestions(value, open);

  const lg = size === 'lg';
  const showHint = !!hints?.length && !typed && value === '';
  const onInput = (v: string) => {
    setValue(v);
    if (v !== '') setTyped(true);
  };
  const trimmed = value.trim();
  const showRecent = trimmed.length < SUGGEST_MIN_CHARS && recent.length > 0;
  const hasSuggestions = data.areas.length > 0 || data.listings.length > 0;
  const expanded = SEARCH_SUGGEST_ENABLED && open && (trimmed.length >= SUGGEST_MIN_CHARS || showRecent);

  const base = () => ({ ...parseSearchFilters(searchParams), ...(purpose ? { purpose } : {}) });

  const search = (term: string) => {
    const q = term.trim();
    setOpen(false);
    if (q) recordRecent(q);
    router.push({ pathname: '/listings', query: filtersToQuery({ ...base(), q: q || undefined }) });
  };
  const pickArea = (id: string) => {
    setOpen(false);
    router.push({ pathname: '/listings', query: filtersToQuery({ ...base(), q: undefined, sub_city_id: id }) });
  };
  const pickListing = (id: string) => {
    setOpen(false);
    router.push(`/listings/${id}`);
  };

  const control = SEARCH_SUGGEST_ENABLED ? (
    <CommandPrimitive.Input
      value={value}
      onValueChange={(v) => {
        navigated.current = false;
        onInput(v);
        setOpen(true);
      }}
      onFocus={() => {
        setFocused(true);
        setOpen(true);
      }}
      onBlur={() => setFocused(false)}
      placeholder={placeholder ?? t('searchPlaceholder')}
      aria-label={t('searchAria')}
      maxLength={200}
      autoComplete="off"
      className={cn(
        'min-w-0 flex-1 bg-transparent px-1 text-foreground outline-none placeholder:text-muted-foreground',
        lg ? 'h-full text-base' : 'h-full text-sm',
        showHint && 'placeholder:text-transparent',
      )}
    />
  ) : (
    <InputGroupInput
      type="search"
      value={value}
      onChange={(e) => onInput(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder={placeholder ?? t('searchPlaceholder')}
      aria-label={t('searchAria')}
      maxLength={200}
      className={cn(
        'h-full px-1 placeholder:text-muted-foreground',
        lg ? 'text-base md:text-base' : 'text-sm md:text-sm',
        showHint && 'placeholder:text-transparent',
      )}
    />
  );

  const field = (
    <InputGroup
      className={cn(
        'rounded-full border-border bg-card shadow-sm hover:border-foreground/20 has-[[data-slot=input-group-control]:focus-visible]:border-brand has-[[data-slot=input-group-control]:focus-visible]:ring-4 has-[[data-slot=input-group-control]:focus-visible]:ring-brand/15',
        lg ? 'h-14' : 'h-10',
      )}
    >
      <InputGroupAddon className={lg ? 'pl-5' : 'pl-3.5'}>
        <Search className={lg ? 'size-5' : 'size-[18px]'} aria-hidden />
      </InputGroupAddon>
      {hints ? (
        // Always wrapped when hints are given (not only while one shows), so the input never remounts mid-typing.
        <div className="relative flex h-full min-w-0 flex-1">
          {control}
          {showHint && (
            <RotatingHint
              hints={hints}
              paused={focused}
              className={cn('px-1 text-muted-foreground', lg ? 'text-base' : 'text-sm')}
            />
          )}
        </div>
      ) : (
        control
      )}
      <InputGroupAddon align="inline-end" className={lg ? 'pr-1.5' : 'pr-1'}>
        <Button type="submit" size={lg ? 'xl' : 'md'} shape="pill" className={lg ? 'h-11' : 'h-8 px-4 text-sm'}>
          {t('searchButton')}
        </Button>
      </InputGroupAddon>
    </InputGroup>
  );

  return (
    <form
      role="search"
      className={cn('group relative', className)}
      onSubmit={(e) => {
        e.preventDefault();
        search(value);
      }}
    >
      {SEARCH_SUGGEST_ENABLED ? (
        <CommandPrimitive
          shouldFilter={false}
          loop
          label={t('searchAria')}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') navigated.current = true;
            if (e.key === 'Escape' && open) {
              e.stopPropagation();
              setOpen(false);
            }
            // cmdk swallows Enter. With nothing to pick (or the arrows untouched on the recent-search
            // list), Enter must still submit what was typed.
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && (!expanded || (!navigated.current && trimmed.length < SUGGEST_MIN_CHARS))) {
              e.preventDefault();
              search(value);
            }
          }}
        >
          <div
            ref={wrapper}
            onBlur={(e) => {
              if (!wrapper.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
            }}
          >
            {field}
            {expanded && (
              <div
                // Keep focus in the input while the pointer is over the list.
                onMouseDown={(e) => e.preventDefault()}
                className="absolute inset-x-0 top-full z-(--z-overlay) mt-2 overflow-hidden rounded-2xl border border-border bg-popover p-1.5 shadow-lg"
              >
                <CommandPrimitive.List
                  aria-label={t('suggestionsAria')}
                  className="max-h-80 overflow-y-auto overscroll-contain"
                >
                  {trimmed.length >= SUGGEST_MIN_CHARS && (
                    <CommandPrimitive.Group>
                      <CommandPrimitive.Item value={SEARCH_ITEM} onSelect={() => search(value)} className={itemClass}>
                        <Search aria-hidden />
                        <span className="min-w-0 truncate">{t('searchFor', { q: trimmed })}</span>
                        {pending && <Loader2 className="ml-auto animate-spin motion-reduce:animate-none" aria-hidden />}
                      </CommandPrimitive.Item>
                    </CommandPrimitive.Group>
                  )}

                  {data.areas.length > 0 && (
                    <CommandPrimitive.Group heading={t('suggestAreas')} className={headingClass}>
                      {data.areas.map((a) => (
                        <CommandPrimitive.Item key={a.id} value={`area-${a.id}`} onSelect={() => pickArea(a.id)} className={itemClass}>
                          <MapPin aria-hidden />
                          <span className="min-w-0 truncate">{a.name}</span>
                        </CommandPrimitive.Item>
                      ))}
                    </CommandPrimitive.Group>
                  )}

                  {data.listings.length > 0 && (
                    <CommandPrimitive.Group heading={t('suggestListings')} className={headingClass}>
                      {data.listings.map((l) => (
                        <CommandPrimitive.Item key={l.id} value={`listing-${l.id}`} onSelect={() => pickListing(l.id)} className={itemClass}>
                          <Home aria-hidden />
                          <span className="min-w-0 flex-1 truncate">{l.title}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{l.area}</span>
                        </CommandPrimitive.Item>
                      ))}
                    </CommandPrimitive.Group>
                  )}

                  {showRecent && (
                    <CommandPrimitive.Group heading={t('suggestRecent')} className={headingClass}>
                      {recent.map((term) => (
                        <CommandPrimitive.Item key={term} value={`recent-${term}`} onSelect={() => search(term)} className={itemClass}>
                          <Clock aria-hidden />
                          <span className="min-w-0 truncate">{term}</span>
                        </CommandPrimitive.Item>
                      ))}
                    </CommandPrimitive.Group>
                  )}

                  {/* Announced politely: results arrive after the debounce. */}
                  <p className="sr-only" role="status" aria-live="polite">
                    {pending
                      ? t('suggestLoading')
                      : trimmed.length >= SUGGEST_MIN_CHARS
                        ? hasSuggestions
                          ? t('suggestCount', { count: data.areas.length + data.listings.length })
                          : t('suggestNone')
                        : ''}
                  </p>
                </CommandPrimitive.List>
              </div>
            )}
          </div>
        </CommandPrimitive>
      ) : (
        field
      )}
    </form>
  );
}
