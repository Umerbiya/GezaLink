'use client';

import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { parseSearchFilters, filtersToQuery, activeFilterCount } from '@/lib/search-params';
import type { SearchFilters, SearchPropertyType } from '@/lib/marketplace-types';

const TYPES: { value: SearchPropertyType; label: string }[] = [
  { value: 'house', label: 'House' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'condo', label: 'Condo' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'land', label: 'Land' },
];
const AMENITIES: { key: keyof SearchFilters; label: string }[] = [
  { key: 'has_parking', label: 'Parking' },
  { key: 'has_generator', label: 'Generator' },
  { key: 'has_water_tank', label: 'Water tank' },
  { key: 'has_elevator', label: 'Elevator' },
  { key: 'has_security_guard', label: 'Security guard' },
  { key: 'has_balcony_terrace', label: 'Balcony / terrace' },
];
const COUNTS = [1, 2, 3, 4];

function Segmented({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{label}</p>
      <div className="flex gap-2">
        <SegBtn active={value == null} onClick={() => onChange(undefined)}>Any</SegBtn>
        {COUNTS.map((c) => (
          <SegBtn key={c} active={value === c} onClick={() => onChange(c)}>
            {c}
            {c === 4 ? '+' : ''}
          </SegBtn>
        ))}
      </div>
    </div>
  );
}

function SegBtn({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'h-9 min-w-11 rounded-md border px-3 text-sm font-medium transition',
        active
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border hover:bg-muted',
      )}
    >
      {children}
    </button>
  );
}

/**
 * Full filter panel. Edits a local draft, then commits to the URL on Apply so a
 * shareable/indexable query string is the single source of truth. Free-text `q`
 * and `sort` are preserved across Apply.
 */
export function FilterSheet({ subCities = [] }: { subCities?: { id: string; name: string }[] }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SearchFilters>({});

  const committed = parseSearchFilters(searchParams);
  const count = activeFilterCount(committed);

  const openSheet = (next: boolean) => {
    if (next) setDraft(parseSearchFilters(searchParams));
    setOpen(next);
  };

  const set = (patch: Partial<SearchFilters>) => setDraft((d) => ({ ...d, ...patch }));

  const toggleType = (t: SearchPropertyType) => {
    const cur = draft.property_type ?? [];
    set({ property_type: cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t] });
  };

  const apply = () => {
    router.push({
      pathname: '/listings',
      query: filtersToQuery({ ...draft, q: committed.q, sort: committed.sort }),
    });
    setOpen(false);
  };

  const numInput = (v: number | undefined, on: (n: number | undefined) => void, ph: string) => (
    <Input
      type="number"
      inputMode="numeric"
      min={0}
      placeholder={ph}
      value={v ?? ''}
      onChange={(e) => on(e.target.value === '' ? undefined : Number(e.target.value))}
    />
  );

  return (
    <Sheet open={open} onOpenChange={openSheet}>
      <SheetTrigger className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-background px-4 text-sm font-medium transition-colors hover:bg-muted">
        <SlidersHorizontal className="size-4" />
        Filters
        {count > 0 && (
          <span className="ml-0.5 grid size-5 place-items-center rounded-full bg-primary text-xs text-primary-foreground">
            {count}
          </span>
        )}
      </SheetTrigger>

      <SheetContent side="right" className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Filters</SheetTitle>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
          {/* Purpose */}
          <div>
            <p className="mb-2 text-sm font-medium">Purpose</p>
            <div className="flex gap-2">
              <SegBtn active={draft.purpose == null} onClick={() => set({ purpose: undefined })}>Any</SegBtn>
              <SegBtn active={draft.purpose === 'sale'} onClick={() => set({ purpose: 'sale' })}>Buy</SegBtn>
              <SegBtn active={draft.purpose === 'rent'} onClick={() => set({ purpose: 'rent' })}>Rent</SegBtn>
            </div>
          </div>

          {/* Property type */}
          <div>
            <p className="mb-2 text-sm font-medium">Property type</p>
            <div className="flex flex-wrap gap-2">
              {TYPES.map((t) => (
                <SegBtn
                  key={t.value}
                  active={(draft.property_type ?? []).includes(t.value)}
                  onClick={() => toggleType(t.value)}
                >
                  {t.label}
                </SegBtn>
              ))}
            </div>
          </div>

          {subCities.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-medium">Sub-city</p>
              <select
                value={draft.sub_city_id ?? ''}
                onChange={(e) => set({ sub_city_id: e.target.value || undefined })}
                className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
              >
                <option value="">Any sub-city</option>
                {subCities.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <Segmented label="Bedrooms" value={draft.bedrooms} onChange={(v) => set({ bedrooms: v })} />
          <Segmented label="Bathrooms" value={draft.bathrooms} onChange={(v) => set({ bathrooms: v })} />

          {/* Price */}
          <div>
            <p className="mb-2 text-sm font-medium">Price (ETB)</p>
            <div className="flex items-center gap-2">
              {numInput(draft.min_price, (n) => set({ min_price: n }), 'Min')}
              <span className="text-muted-foreground">–</span>
              {numInput(draft.max_price, (n) => set({ max_price: n }), 'Max')}
            </div>
          </div>

          {/* Area */}
          <div>
            <p className="mb-2 text-sm font-medium">Area (m²)</p>
            <div className="flex items-center gap-2">
              {numInput(draft.min_area, (n) => set({ min_area: n }), 'Min')}
              <span className="text-muted-foreground">–</span>
              {numInput(draft.max_area, (n) => set({ max_area: n }), 'Max')}
            </div>
          </div>

          {/* Amenities */}
          <div>
            <p className="mb-3 text-sm font-medium">Amenities</p>
            <div className="space-y-3">
              <label className="flex items-center justify-between text-sm">
                Furnished
                <Switch
                  checked={!!draft.is_furnished}
                  onCheckedChange={(v) => set({ is_furnished: v || undefined })}
                />
              </label>
              {AMENITIES.map((a) => (
                <label key={String(a.key)} className="flex items-center justify-between text-sm">
                  {a.label}
                  <Switch
                    checked={!!draft[a.key]}
                    onCheckedChange={(v) => set({ [a.key]: v || undefined } as Partial<SearchFilters>)}
                  />
                </label>
              ))}
            </div>
          </div>
        </div>

        <SheetFooter className="flex-row gap-2 border-t px-4 py-3">
          <Button variant="outline" className="flex-1" onClick={() => setDraft({})}>
            Reset
          </Button>
          <Button className="flex-1" onClick={apply}>
            Show results
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
