'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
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

/**
 * Types and amenities reuse the shared `card.*` / `amenities.*` catalogs rather
 * than carrying their own English labels — the same key sets the property card
 * and the detail page render, so the three surfaces can never drift.
 */
const TYPES: { value: SearchPropertyType; key: string }[] = [
  { value: 'house', key: 'typeHouse' },
  { value: 'apartment', key: 'typeApartment' },
  { value: 'condo', key: 'typeCondo' },
  { value: 'commercial', key: 'typeCommercial' },
  { value: 'land', key: 'typeLand' },
];
const AMENITIES: { key: keyof SearchFilters; messageKey: string }[] = [
  { key: 'has_parking', messageKey: 'parking' },
  { key: 'has_generator', messageKey: 'generator' },
  { key: 'has_water_tank', messageKey: 'waterTank' },
  { key: 'has_elevator', messageKey: 'elevator' },
  { key: 'has_security_guard', messageKey: 'securityGuard' },
  { key: 'has_balcony_terrace', messageKey: 'balconyTerrace' },
];
const COUNTS = [1, 2, 3, 4];

function Segmented({
  label,
  anyLabel,
  value,
  onChange,
}: {
  label: string;
  anyLabel: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{label}</p>
      <div className="flex gap-2">
        <SegBtn active={value == null} onClick={() => onChange(undefined)}>{anyLabel}</SegBtn>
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
  const t = useTranslations('listings');
  const tCard = useTranslations('card');
  const tAmenity = useTranslations('amenities');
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
        {t('filters.title')}
        {count > 0 && (
          <span className="ml-0.5 grid size-5 place-items-center rounded-full bg-primary text-xs text-primary-foreground">
            {count}
          </span>
        )}
      </SheetTrigger>

      <SheetContent side="right" className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{t('filters.title')}</SheetTitle>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
          {/* Purpose */}
          <div>
            <p className="mb-2 text-sm font-medium">{t('filters.purpose')}</p>
            <div className="flex gap-2">
              <SegBtn active={draft.purpose == null} onClick={() => set({ purpose: undefined })}>
                {t('filters.any')}
              </SegBtn>
              <SegBtn active={draft.purpose === 'sale'} onClick={() => set({ purpose: 'sale' })}>
                {tCard('forSale')}
              </SegBtn>
              <SegBtn active={draft.purpose === 'rent'} onClick={() => set({ purpose: 'rent' })}>
                {tCard('forRent')}
              </SegBtn>
            </div>
          </div>

          {/* Property type */}
          <div>
            <p className="mb-2 text-sm font-medium">{t('filters.propertyType')}</p>
            <div className="flex flex-wrap gap-2">
              {TYPES.map((ty) => (
                <SegBtn
                  key={ty.value}
                  active={(draft.property_type ?? []).includes(ty.value)}
                  onClick={() => toggleType(ty.value)}
                >
                  {tCard(ty.key)}
                </SegBtn>
              ))}
            </div>
          </div>

          {subCities.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-medium">{t('filters.subCity')}</p>
              <select
                value={draft.sub_city_id ?? ''}
                onChange={(e) => set({ sub_city_id: e.target.value || undefined })}
                className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
              >
                <option value="">{t('filters.anySubCity')}</option>
                {subCities.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <Segmented
            label={t('filters.bedrooms')}
            anyLabel={t('filters.any')}
            value={draft.bedrooms}
            onChange={(v) => set({ bedrooms: v })}
          />
          <Segmented
            label={t('filters.bathrooms')}
            anyLabel={t('filters.any')}
            value={draft.bathrooms}
            onChange={(v) => set({ bathrooms: v })}
          />

          {/* Price */}
          <div>
            <p className="mb-2 text-sm font-medium">{t('filters.price')}</p>
            <div className="flex items-center gap-2">
              {numInput(draft.min_price, (n) => set({ min_price: n }), t('filters.min'))}
              <span className="text-muted-foreground">–</span>
              {numInput(draft.max_price, (n) => set({ max_price: n }), t('filters.max'))}
            </div>
          </div>

          {/* Area */}
          <div>
            <p className="mb-2 text-sm font-medium">{t('filters.area')}</p>
            <div className="flex items-center gap-2">
              {numInput(draft.min_area, (n) => set({ min_area: n }), t('filters.min'))}
              <span className="text-muted-foreground">–</span>
              {numInput(draft.max_area, (n) => set({ max_area: n }), t('filters.max'))}
            </div>
          </div>

          {/* Amenities */}
          <div>
            <p className="mb-3 text-sm font-medium">{t('filters.amenities')}</p>
            <div className="space-y-3">
              <label className="flex items-center justify-between text-sm">
                {tAmenity('furnished')}
                <Switch
                  checked={!!draft.is_furnished}
                  onCheckedChange={(v) => set({ is_furnished: v || undefined })}
                />
              </label>
              {AMENITIES.map((a) => (
                <label key={String(a.key)} className="flex items-center justify-between text-sm">
                  {tAmenity(a.messageKey)}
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
            {t('filters.reset')}
          </Button>
          <Button className="flex-1" onClick={apply}>
            {t('filters.showResults')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
