'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, SlidersHorizontal } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter, usePathname } from '@/i18n/navigation';
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldGroup, FieldLabel, FieldSet, FieldLegend } from '@/components/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { AreaSelect, type Area } from '@/components/marketplace/area-select';
import { ChoiceGroup, type Choice } from '@/components/marketplace/choice-group';
import { countFilteredListings } from '@/src/app/[locale]/(public)/actions';
import { useMediaQuery } from '@/lib/use-media-query';
import { parseSearchFilters, filtersToQuery, activeFilterCount } from '@/lib/search-params';
import { formatEtbCompact } from '@/lib/utils';
import type { SearchFilters, SearchPropertyType, SearchPurpose } from '@/lib/marketplace-types';

/**
 * Types and amenities reuse the shared `card.*` / `amenities.*` catalogs rather than carrying
 * their own English labels: the same key sets the property card and the detail page render, so
 * the three surfaces can never drift.
 */
const TYPES: { value: SearchPropertyType; key: string }[] = [
  { value: 'house', key: 'typeHouse' },
  { value: 'apartment', key: 'typeApartment' },
  { value: 'condo', key: 'typeCondo' },
  { value: 'commercial', key: 'typeCommercial' },
  { value: 'land', key: 'typeLand' },
];
const AMENITIES: { key: keyof SearchFilters; messageKey: string }[] = [
  { key: 'is_furnished', messageKey: 'furnished' },
  { key: 'has_parking', messageKey: 'parking' },
  { key: 'has_generator', messageKey: 'generator' },
  { key: 'has_water_tank', messageKey: 'waterTank' },
  { key: 'has_elevator', messageKey: 'elevator' },
  { key: 'has_security_guard', messageKey: 'securityGuard' },
  { key: 'has_balcony_terrace', messageKey: 'balconyTerrace' },
];

/**
 * Rent is quoted per month and sale as a lump sum, six orders of magnitude apart, so the slider
 * and the presets only make sense once a purpose is chosen. `presets` are [min, max] with `null`
 * for open-ended.
 */
const PRICE_SCALE: Record<SearchPurpose, { max: number; step: number; presets: [number | null, number | null][] }> = {
  rent: {
    max: 200_000,
    step: 1_000,
    presets: [[null, 20_000], [20_000, 50_000], [50_000, 100_000], [100_000, null]],
  },
  sale: {
    max: 100_000_000,
    step: 500_000,
    presets: [[null, 5_000_000], [5_000_000, 10_000_000], [10_000_000, 25_000_000], [25_000_000, null]],
  },
};

/** Beds: 1–3 are exact matches and 4 means "4 or more" (SQL `bedrooms >= 4`). Baths cap at 3+. */
const BED_CHOICES = [1, 2, 3, 4];
const BATH_CHOICES = [1, 2, 3];

const COUNT_DEBOUNCE_MS = 350;

type Count = { state: 'idle' } | { state: 'loading' } | { state: 'ready'; n: number };

/**
 * Full filter panel. Edits a local draft, then commits to the URL on Apply so a shareable,
 * indexable query string stays the single source of truth. Free-text `q` and `sort` are kept
 * across Apply. While open it asks the server how many homes the draft would show, so the button
 * reads "Show 132 homes" instead of promising nothing. A right-hand sheet from `md`, a bottom
 * sheet below it.
 */
export function FilterSheet({ subCities = [] }: { subCities?: Area[] }) {
  const t = useTranslations('listings');
  const tCard = useTranslations('card');
  const tAmenity = useTranslations('amenities');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const ids = useId();
  const wide = useMediaQuery('(min-width: 768px)');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SearchFilters>({});
  const [count, setCount] = useState<Count>({ state: 'idle' });
  const countRequest = useRef(0);

  const committed = parseSearchFilters(searchParams);
  const activeCount = activeFilterCount(committed);

  const priceInvalid = draft.min_price != null && draft.max_price != null && draft.min_price > draft.max_price;
  const areaInvalid = draft.min_area != null && draft.max_area != null && draft.min_area > draft.max_area;
  const invalid = priceInvalid || areaInvalid;

  const set = (patch: Partial<SearchFilters>) => setDraft((d) => ({ ...d, ...patch }));

  const onOpenChange = (next: boolean) => {
    if (next) {
      setDraft(parseSearchFilters(searchParams));
      setCount({ state: 'idle' });
    }
    setOpen(next);
  };

  // Debounced "how many would this show". A stale response (an older request id) is dropped.
  const countKey = JSON.stringify(filtersToQuery({ ...draft, q: committed.q }));
  useEffect(() => {
    if (!open || invalid) return;
    const id = ++countRequest.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marks the debounce window; the answer arrives from a server action
    setCount({ state: 'loading' });
    const timer = setTimeout(async () => {
      try {
        const n = await countFilteredListings({ ...draft, q: committed.q, sort: undefined });
        if (id === countRequest.current) setCount(n == null ? { state: 'idle' } : { state: 'ready', n });
      } catch {
        if (id === countRequest.current) setCount({ state: 'idle' });
      }
    }, COUNT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // `countKey` stands for `draft` + `committed.q`; listing them would re-run on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invalid, countKey]);

  const apply = () => {
    router.push({ pathname, query: filtersToQuery({ ...draft, q: committed.q, sort: committed.sort }) });
    setOpen(false);
  };

  const countLabel =
    count.state === 'ready' && !invalid ? t('filters.showHomes', { count: count.n }) : t('filters.showResults');

  // ---- choices -------------------------------------------------------------------------------
  const anyLabel = t('filters.any');
  const purposeChoices: Choice<string>[] = [
    { value: 'any', label: anyLabel },
    { value: 'sale', label: tCard('forSale') },
    { value: 'rent', label: tCard('forRent') },
  ];
  const countChoices = (values: number[], plusFrom: number): Choice<string>[] => [
    { value: 'any', label: anyLabel },
    ...values.map((n) => ({ value: String(n), label: n >= plusFrom ? `${n}+` : String(n) })),
  ];
  const typeChoices: Choice<SearchPropertyType>[] = TYPES.map((ty) => ({ value: ty.value, label: tCard(ty.key) }));

  // ---- price ---------------------------------------------------------------------------------
  const scale = draft.purpose ? PRICE_SCALE[draft.purpose] : null;
  const unit = draft.purpose === 'rent' ? 'month' : 'sale';
  const presetKey = (min: number | null, max: number | null) => `${min ?? ''}-${max ?? ''}`;
  const presetChoices: Choice<string>[] = scale
    ? scale.presets.map(([min, max]) => ({
        value: presetKey(min, max),
        label:
          min == null
            ? t('filters.presetUnder', { amount: formatEtbCompact(max!, unit) })
            : max == null
              ? t('filters.presetOver', { amount: formatEtbCompact(min, unit) })
              : `${formatEtbCompact(min).replace(' ETB', '')} – ${formatEtbCompact(max, unit)}`,
      }))
    : [];
  const currentPreset = presetKey(draft.min_price ?? null, draft.max_price ?? null);

  const numberInput = (
    id: string,
    value: number | undefined,
    onValue: (n: number | undefined) => void,
    placeholder: string,
    invalidField: boolean,
    addon: string,
  ) => (
    <InputGroup className="h-10">
      <InputGroupInput
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        placeholder={placeholder}
        value={value ?? ''}
        aria-invalid={invalidField || undefined}
        onChange={(e) => onValue(e.target.value === '' ? undefined : Number(e.target.value))}
        className="h-full [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>{addon}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );

  const rangeRow = (
    legend: string,
    addon: string,
    minId: string,
    maxId: string,
    min: number | undefined,
    max: number | undefined,
    onMin: (n: number | undefined) => void,
    onMax: (n: number | undefined) => void,
    bad: boolean,
  ) => (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <div className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel htmlFor={minId} className="sr-only">
            {legend}: {t('filters.min')}
          </FieldLabel>
          {numberInput(minId, min, onMin, t('filters.min'), bad, addon)}
        </Field>
        <Field>
          <FieldLabel htmlFor={maxId} className="sr-only">
            {legend}: {t('filters.max')}
          </FieldLabel>
          {numberInput(maxId, max, onMax, t('filters.max'), bad, addon)}
        </Field>
      </div>
      {bad && <FieldError>{t('filters.rangeError')}</FieldError>}
    </FieldSet>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger render={<Button type="button" variant="outline" size="md" />}>
        <SlidersHorizontal aria-hidden />
        {t('filters.title')}
        {activeCount > 0 && (
          <Badge size="lg" className="min-w-6 px-1.5" aria-label={t('filters.activeCount', { count: activeCount })}>
            {activeCount}
          </Badge>
        )}
      </SheetTrigger>

      <SheetContent
        side={wide ? 'right' : 'bottom'}
        closeLabel={tCommon('close')}
        className="flex w-full flex-col gap-0 data-[side=bottom]:max-h-[92dvh] data-[side=bottom]:rounded-t-2xl sm:max-w-md"
      >
        <SheetHeader>
          <SheetTitle>{t('filters.title')}</SheetTitle>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <FieldGroup className="gap-7">
            <FieldSet>
              <FieldLegend variant="label">{t('filters.purpose')}</FieldLegend>
              <ChoiceGroup
                choices={purposeChoices}
                value={[draft.purpose ?? 'any']}
                onChange={([v]) => set({ purpose: v === 'any' ? undefined : (v as SearchPurpose) })}
                aria-label={t('filters.purpose')}
              />
            </FieldSet>

            <FieldSet>
              <FieldLegend variant="label">{t('filters.propertyType')}</FieldLegend>
              <ChoiceGroup
                multiple
                choices={typeChoices}
                value={draft.property_type ?? []}
                onChange={(next) => set({ property_type: next.length ? next : undefined })}
                aria-label={t('filters.propertyType')}
              />
            </FieldSet>

            {subCities.length > 0 && (
              <Field>
                <FieldLabel htmlFor={`${ids}-area`}>{t('filters.subCity')}</FieldLabel>
                <AreaSelect
                  id={`${ids}-area`}
                  areas={subCities}
                  value={draft.sub_city_id}
                  onChange={(id) => set({ sub_city_id: id })}
                />
              </Field>
            )}

            <FieldSet>
              <FieldLegend variant="label">{t('filters.bedrooms')}</FieldLegend>
              <ChoiceGroup
                choices={countChoices(BED_CHOICES, 4)}
                value={[draft.bedrooms == null ? 'any' : String(draft.bedrooms)]}
                onChange={([v]) => set({ bedrooms: v === 'any' ? undefined : Number(v) })}
                aria-label={t('filters.bedrooms')}
              />
            </FieldSet>

            <FieldSet>
              <FieldLegend variant="label">{t('filters.bathrooms')}</FieldLegend>
              <ChoiceGroup
                choices={countChoices(BATH_CHOICES, 3)}
                value={[draft.bathrooms == null ? 'any' : String(draft.bathrooms)]}
                onChange={([v]) => set({ bathrooms: v === 'any' ? undefined : Number(v) })}
                aria-label={t('filters.bathrooms')}
              />
            </FieldSet>

            <div className="space-y-4">
              {rangeRow(
                t('filters.price'),
                'ETB',
                `${ids}-min-price`,
                `${ids}-max-price`,
                draft.min_price,
                draft.max_price,
                (n) => set({ min_price: n }),
                (n) => set({ max_price: n }),
                priceInvalid,
              )}
              {scale ? (
                <>
                  <Slider
                    min={0}
                    max={scale.max}
                    step={scale.step}
                    value={[Math.min(draft.min_price ?? 0, scale.max), Math.min(draft.max_price ?? scale.max, scale.max)]}
                    thumbLabels={[t('filters.min'), t('filters.max')]}
                    onValueChange={(v) => {
                      const [lo, hi] = v as number[];
                      set({ min_price: lo <= 0 ? undefined : lo, max_price: hi >= scale.max ? undefined : hi });
                    }}
                    className="px-1.5"
                  />
                  <ChoiceGroup
                    pill
                    choices={presetChoices}
                    value={presetChoices.some((c) => c.value === currentPreset) ? [currentPreset] : []}
                    onChange={([v]) => {
                      const preset = scale.presets.find(([min, max]) => presetKey(min, max) === v);
                      if (preset) set({ min_price: preset[0] ?? undefined, max_price: preset[1] ?? undefined });
                    }}
                    aria-label={t('filters.pricePresets')}
                    className="[&>*]:h-9 [&>*]:px-3"
                  />
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{t('filters.pickPurposeForPrice')}</p>
              )}
            </div>

            {rangeRow(
              t('filters.area'),
              'm²',
              `${ids}-min-area`,
              `${ids}-max-area`,
              draft.min_area,
              draft.max_area,
              (n) => set({ min_area: n }),
              (n) => set({ max_area: n }),
              areaInvalid,
            )}

            <FieldSet>
              <FieldLegend variant="label">{t('filters.amenities')}</FieldLegend>
              <FieldGroup className="gap-3">
                {AMENITIES.map((a) => {
                  const id = `${ids}-${String(a.key)}`;
                  return (
                    <Field key={String(a.key)} orientation="horizontal">
                      <FieldLabel htmlFor={id} className="flex-1 font-normal">
                        {tAmenity(a.messageKey)}
                      </FieldLabel>
                      <Switch
                        id={id}
                        checked={!!draft[a.key]}
                        onCheckedChange={(v) => set({ [a.key]: v || undefined } as Partial<SearchFilters>)}
                        className="data-[state=checked]:bg-primary dark:data-[state=checked]:bg-primary"
                      />
                    </Field>
                  );
                })}
              </FieldGroup>
            </FieldSet>
          </FieldGroup>
        </div>

        <SheetFooter className="flex-row gap-2 border-t px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <Button type="button" variant="ghost" size="touch" onClick={() => setDraft({})}>
            {t('filters.clearAll')}
          </Button>
          <Button type="button" size="touch" className="flex-1" onClick={apply} disabled={invalid}>
            {count.state === 'loading' && !invalid && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
            {countLabel}
          </Button>
          {/* The button label changes as the count arrives; say so once, politely. */}
          <p className="sr-only" role="status" aria-live="polite">
            {count.state === 'ready' && !invalid ? t('filters.matchCount', { count: count.n }) : ''}
          </p>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
