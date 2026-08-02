import { X } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { RangeSlider } from '@/components/ui/range-slider';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { ListingPurpose, SearchFilters } from '@/types/search';

/** Inclusive value domain for a slider (min < max). */
export interface Bounds {
  min: number;
  max: number;
}

export interface FiltersSheetProps {
  filters: SearchFilters;
  /** Distinct sub-city names available in the current data. */
  subcities: string[];
  /** Price domain across the current data, drives the price slider. */
  priceBounds: Bounds;
  /** Area (m²) domain across the current data, drives the size slider. */
  areaBounds: Bounds;
  onClose: () => void;
  onApply: (next: SearchFilters) => void;
}

function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cn(
        'rounded-pill border px-4 py-2',
        active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
      )}
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      <Body className={cn('text-[13px] font-medium', active ? 'text-white' : 'text-ink-secondary')}>
        {label}
      </Body>
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-2.5">
      <Caption className="uppercase tracking-widest text-ink-muted">{title}</Caption>
      {children}
    </View>
  );
}

/** Compact ETB label, e.g. 55000 -> "55K", 8500000 -> "8.5M". */
function compactEtb(v: number): string {
  if (v >= 1_000_000) return `${Number((v / 1_000_000).toFixed(1))}M`;
  if (v >= 1_000) return `${Math.round(v / 1_000)}K`;
  return String(Math.round(v));
}

/** A "nice" step: ~1/50th of the span, rounded so drags land on tidy numbers. */
function niceStep(span: number): number {
  if (span <= 0) return 1;
  const raw = span / 50;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  return Math.max(1, Math.round(raw / mag) * mag);
}

export function FiltersSheet({
  filters,
  subcities,
  priceBounds,
  areaBounds,
  onClose,
  onApply,
}: FiltersSheetProps) {
  const colors = useThemeColors();
  const [purpose, setPurpose] = useState<ListingPurpose | undefined>(filters.purpose);
  const [priceLow, setPriceLow] = useState(filters.priceMin ?? priceBounds.min);
  const [priceHigh, setPriceHigh] = useState(filters.priceMax ?? priceBounds.max);
  const [areaLow, setAreaLow] = useState(filters.areaMin ?? areaBounds.min);
  const [areaHigh, setAreaHigh] = useState(filters.areaMax ?? areaBounds.max);
  const [minBeds, setMinBeds] = useState<number | undefined>(filters.minBeds);
  const [minBaths, setMinBaths] = useState<number | undefined>(filters.minBaths);
  const [subcity, setSubcity] = useState<string | undefined>(filters.subcity);
  // Bumped on "Clear all" to remount the sliders back to their track ends.
  const [resetKey, setResetKey] = useState(0);

  const priceRange = priceBounds.max > priceBounds.min;
  const areaRange = areaBounds.max > areaBounds.min;

  const onPriceChange = useCallback((lo: number, hi: number) => {
    setPriceLow(lo);
    setPriceHigh(hi);
  }, []);
  const onAreaChange = useCallback((lo: number, hi: number) => {
    setAreaLow(lo);
    setAreaHigh(hi);
  }, []);

  const clearAll = () => {
    setPurpose(undefined);
    setPriceLow(priceBounds.min);
    setPriceHigh(priceBounds.max);
    setAreaLow(areaBounds.min);
    setAreaHigh(areaBounds.max);
    setMinBeds(undefined);
    setMinBaths(undefined);
    setSubcity(undefined);
    setResetKey((k) => k + 1);
  };

  const apply = () => {
    onApply({
      ...filters,
      purpose,
      // Values at the track ends mean "no bound" — keeps the active-filter count honest.
      priceMin: priceRange && priceLow > priceBounds.min ? priceLow : undefined,
      priceMax: priceRange && priceHigh < priceBounds.max ? priceHigh : undefined,
      areaMin: areaRange && areaLow > areaBounds.min ? areaLow : undefined,
      areaMax: areaRange && areaHigh < areaBounds.max ? areaHigh : undefined,
      minBeds,
      minBaths,
      subcity,
    });
    onClose();
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 justify-end bg-black/40">
          <View className="max-h-[88%] rounded-t-card bg-neutral-bg pb-8">
            <View className="items-center pt-3">
              <View className="h-1 w-10 rounded-full bg-card-border" />
            </View>
            <View className="flex-row items-center justify-between px-5 pb-1 pt-3">
              <Heading level="h3">Filters</Heading>
              <View className="flex-row items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear all filters"
                  onPress={clearAll}
                  hitSlop={8}
                >
                  <Caption className="font-semibold text-brand-primary">Clear all</Caption>
                </Pressable>
                <IconButton
                  accessibilityLabel="Close"
                  onPress={onClose}
                  icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
                />
              </View>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, gap: 20 }}
            >
              <Section title="Purpose">
                <View className="flex-row gap-2">
                  <Chip label="Any" active={!purpose} onPress={() => setPurpose(undefined)} />
                  <Chip label="For rent" active={purpose === 'rent'} onPress={() => setPurpose('rent')} />
                  <Chip label="For sale" active={purpose === 'sale'} onPress={() => setPurpose('sale')} />
                </View>
              </Section>

              {priceRange ? (
                <Section title="Price (ETB)">
                  <RangeSlider
                    key={`price-${resetKey}`}
                    min={priceBounds.min}
                    max={priceBounds.max}
                    step={niceStep(priceBounds.max - priceBounds.min)}
                    low={priceLow}
                    high={priceHigh}
                    onChange={onPriceChange}
                    formatLabel={compactEtb}
                  />
                </Section>
              ) : null}

              {areaRange ? (
                <Section title="Size (m²)">
                  <RangeSlider
                    key={`area-${resetKey}`}
                    min={areaBounds.min}
                    max={areaBounds.max}
                    step={niceStep(areaBounds.max - areaBounds.min)}
                    low={areaLow}
                    high={areaHigh}
                    onChange={onAreaChange}
                    formatLabel={(v) => `${Math.round(v)} m²`}
                  />
                </Section>
              ) : null}

              <Section title="Bedrooms">
                <View className="flex-row flex-wrap gap-2">
                  <Chip label="Any" active={minBeds == null} onPress={() => setMinBeds(undefined)} />
                  {[1, 2, 3, 4].map((n) => (
                    <Chip key={n} label={`${n}+`} active={minBeds === n} onPress={() => setMinBeds(n)} />
                  ))}
                </View>
              </Section>

              <Section title="Bathrooms">
                <View className="flex-row flex-wrap gap-2">
                  <Chip label="Any" active={minBaths == null} onPress={() => setMinBaths(undefined)} />
                  {[1, 2, 3].map((n) => (
                    <Chip key={n} label={`${n}+`} active={minBaths === n} onPress={() => setMinBaths(n)} />
                  ))}
                </View>
              </Section>

              {subcities.length > 0 ? (
                <Section title="Sub-city">
                  <View className="flex-row flex-wrap gap-2">
                    <Chip label="Any" active={!subcity} onPress={() => setSubcity(undefined)} />
                    {subcities.map((sc) => (
                      <Chip key={sc} label={sc} active={subcity === sc} onPress={() => setSubcity(sc)} />
                    ))}
                  </View>
                </Section>
              ) : null}

              <Button label="Apply filters" size="lg" onPress={apply} />
            </ScrollView>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
