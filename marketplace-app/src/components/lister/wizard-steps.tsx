import { Bath, Bed, Building2, Check, ChevronDown, GraduationCap, HardHat, Hospital, Info, Layers, MapPin, Sparkles, Square, Store, Trees } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, Switch, TextInput, View } from 'react-native';

import { Chip, FieldError, FieldLabel, OptionSheet, Section, Stepper } from '@/components/lister/form-bits';
import { MapPicker } from '@/components/map-picker';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { AMENITIES, CONSTRUCTION_STATUSES, LIMITS, PROPERTY_TYPES, PURPOSES, type FieldError as FieldErrorCode, type WizardValues } from '@/lib/listing-wizard';
import { fieldErrorCopy } from '@/lib/wizard-copy';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { SubCityOption } from '@/types/listing-management';

/** Fields the shared wizard rules do not carry (the web wizard has none of them): kept beside the values by the form. */
export interface Extras {
  woreda: string;
  /** Comma-separated facility names. */
  schools: string;
  hospitals: string;
  markets: string;
}
export const emptyExtras = (): Extras => ({ woreda: '', schools: '', hospitals: '', markets: '' });
export const splitNames = (v: string): string[] => v.split(',').map((x) => x.trim()).filter(Boolean);
export const joinNames = (v: string[] | null | undefined): string => (v ?? []).join(', ');

export interface StepProps {
  values: WizardValues;
  errors: Partial<Record<string, FieldErrorCode>>;
  set: <K extends keyof WizardValues>(key: K, value: WizardValues[K]) => void;
}

function useFieldError(errors: StepProps['errors']) {
  const { t } = useTranslation();
  return (field: string): string | undefined => {
    const code = errors[field];
    if (!code) return undefined;
    const { key, params } = fieldErrorCopy(code);
    return t(key, params);
  };
}

/** Floors as a labelled list: basements B3..B1 (negative), Ground (0), then 1..40. */
function floorOptions(): { value: string; label: string }[] {
  return [
    { value: '-3', label: 'Basement 3 (B3)' },
    { value: '-2', label: 'Basement 2 (B2)' },
    { value: '-1', label: 'Basement 1 (B1)' },
    { value: '0', label: 'Ground floor (G)' },
    ...Array.from({ length: 40 }, (_, i) => ({ value: String(i + 1), label: `Floor ${i + 1}` })),
  ];
}

const ROW = 'flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3.5';

/** A bordered row with a label, an optional caption and a switch. */
function SwitchRow({ label, caption, value, onChange }: { label: string; caption?: string; value: boolean; onChange: (v: boolean) => void }) {
  const colors = useThemeColors();
  return (
    <Pressable accessibilityRole="button" onPress={() => onChange(!value)} className="flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3">
      <View className="flex-1 pr-3">
        <Body className="text-[14px] font-medium">{label}</Body>
        {caption ? <Caption className="text-ink-secondary">{caption}</Caption> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.brand.primary, false: colors.card.border }} thumbColor={colors.white} accessibilityLabel={label} />
    </Pressable>
  );
}

/** Basic information: what is listed, its title, price and construction status. */
export function BasicSection({ values, errors, set }: StepProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const err = useFieldError(errors);
  const [pickConstruction, setPickConstruction] = useState(false);
  const constructionOptions = CONSTRUCTION_STATUSES.map((c) => ({ value: c, label: t(`wizard.construction.${c}` as MessageKey) }));
  const constructionLabel = constructionOptions.find((o) => o.value === values.construction_status)?.label ?? '';

  return (
    <Section icon={<Building2 size={18} color={colors.brand.primary} strokeWidth={2} />} title={t('wizard.section.basic')} hint={t('wizard.section.basicHint')}>
      <View className="gap-2">
        <FieldLabel label={t('wizard.field.purpose')} required />
        <View className="flex-row gap-2">
          {PURPOSES.map((p) => (
            <Chip key={p} label={t(p === 'rent' ? 'wizard.field.purposeRent' : 'wizard.field.purposeSale')} active={values.purpose === p} onPress={() => set('purpose', p)} />
          ))}
        </View>
        <FieldError message={err('purpose')} />
      </View>

      <View className="gap-2">
        <FieldLabel label={t('wizard.field.propertyType')} required />
        <View className="flex-row flex-wrap gap-2">
          {PROPERTY_TYPES.map((p) => (
            <Chip key={p} label={t(`wizard.type.${p}` as MessageKey)} active={values.property_type === p} onPress={() => set('property_type', p)} />
          ))}
        </View>
        <FieldError message={err('property_type')} />
      </View>

      <View>
        <InputField label={t('wizard.field.title')} value={values.title} onChangeText={(v) => set('title', v)} maxLength={LIMITS.maxTitle} error={err('title')} autoCapitalize="sentences" />
        <Caption className="ml-1 mt-1.5">{t('wizard.field.titleHint', { min: LIMITS.minTitle })}</Caption>
      </View>

      <View className="gap-2">
        <InputField
          label={values.purpose === 'sale' ? t('wizard.field.priceSale') : t('wizard.field.priceRent')}
          value={values.price}
          onChangeText={(v) => set('price', v.replace(/[^\d.,]/g, ''))}
          keyboardType="number-pad"
          error={err('price')}
        />
        <SwitchRow label={t('wizard.field.negotiable')} value={values.is_negotiable} onChange={(v) => set('is_negotiable', v)} />
      </View>

      <View className="gap-2">
        <FieldLabel label={t('wizard.field.construction')} />
        <Pressable accessibilityRole="button" onPress={() => setPickConstruction(true)} className={ROW} style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}>
          <View className="flex-row items-center gap-3">
            <HardHat size={16} color={colors.ink.muted} strokeWidth={2} />
            <Body className="text-[15px]">{constructionLabel}</Body>
          </View>
          <ChevronDown size={18} color={colors.ink.muted} strokeWidth={2} />
        </Pressable>
      </View>

      <OptionSheet
        visible={pickConstruction}
        title={t('wizard.field.construction')}
        options={constructionOptions}
        value={values.construction_status}
        onSelect={(v) => set('construction_status', v)}
        onClose={() => setPickConstruction(false)}
      />
    </Section>
  );
}

/** Where: the sub-city, the neighbourhood and an optional pin (shown to seekers only as an approximate area). */
export function LocationStep({ values, errors, set, subCities, extras, setExtra }: StepProps & { subCities: SubCityOption[]; extras: Extras; setExtra: (k: keyof Extras, v: string) => void }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const { colorScheme } = useColorScheme();
  const err = useFieldError(errors);
  const [pickSubCity, setPickSubCity] = useState(false);
  const [pickPin, setPickPin] = useState(false);

  const options = useMemo(
    () => subCities.map((s) => ({ value: s.id, label: s.subcityName, subtitle: s.cityName })),
    [subCities],
  );
  const selected = subCities.find((s) => s.id === values.sub_city_id);
  const [pickedCity, setPickedCity] = useState<string | undefined>();
  const cities = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of subCities) if (!seen.has(s.cityId)) seen.set(s.cityId, s.cityName);
    return [...seen].map(([id, name]) => ({ id, name }));
  }, [subCities]);
  // The city is the chosen one, else the sub-city's own, else Addis Ababa (or the first).
  const cityId = pickedCity ?? selected?.cityId ?? (cities.find((c) => c.name.toLowerCase().includes('addis')) ?? cities[0])?.id;
  const cityOptions = useMemo(() => options.filter((o) => subCities.find((s) => s.id === o.value)?.cityId === cityId), [options, subCities, cityId]);
  const hasPin = values.lat !== null && values.lng !== null;

  return (
    <Section icon={<MapPin size={18} color={colors.brand.primary} strokeWidth={2} />} title={t('wizard.step.location')} hint={t('wizard.hint.location')}>
      {cities.length > 0 ? (
        <View className="gap-2">
          <FieldLabel label={t('wizard.field.city')} required />
          <View className="flex-row flex-wrap gap-2">
            {cities.map((c) => (
              <Chip
                key={c.id}
                label={c.name}
                active={cityId === c.id}
                onPress={() => {
                  setPickedCity(c.id);
                  if (selected && selected.cityId !== c.id) set('sub_city_id', '');
                }}
              />
            ))}
          </View>
        </View>
      ) : null}

      <View className="gap-2">
        <FieldLabel label={t('wizard.field.subCity')} required />
        <Pressable
          accessibilityRole="button"
          onPress={() => setPickSubCity(true)}
          className={cn(ROW, errors.sub_city_id && 'border-danger')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <Body className={cn('flex-1 text-[15px]', selected ? 'font-medium text-ink' : 'text-ink-muted')}>
            {selected ? `${selected.subcityName}, ${selected.cityName}` : t('wizard.subCityPlaceholder')}
          </Body>
          <ChevronDown size={18} color={colors.ink.muted} strokeWidth={2} />
        </Pressable>
        <FieldError message={err('sub_city_id')} />
      </View>

      <InputField label={t('wizard.field.woreda')} value={extras.woreda} onChangeText={(v) => setExtra('woreda', v)} maxLength={120} autoCapitalize="words" />

      <View>
        <InputField label={t('wizard.field.neighborhood')} value={values.neighborhood} onChangeText={(v) => set('neighborhood', v)} maxLength={120} autoCapitalize="words" />
        <Caption className="ml-1 mt-1.5">{t('wizard.field.neighborhoodHint')}</Caption>
      </View>

      <View className="gap-2">
        <FieldLabel label={`${t('wizard.map.label')} (${t('wizard.map.optional')})`} />
        <Pressable
          accessibilityRole="button"
          onPress={() => setPickPin(true)}
          className="flex-row items-center gap-3 rounded-field border border-card-border bg-neutral-bg px-4 py-3.5"
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
            <MapPin size={18} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <View className="flex-1">
            <Body className="text-[14px] font-medium">{hasPin ? t('wizard.map.change') : t('wizard.map.open')}</Body>
            <Caption className="mt-0.5 text-ink-secondary">
              {hasPin ? `${(values.lat as number).toFixed(5)}, ${(values.lng as number).toFixed(5)}` : t('wizard.map.unset')}
            </Caption>
          </View>
          {hasPin ? <Check size={18} color={colors.brand.primary} strokeWidth={2.4} /> : null}
        </Pressable>
        {hasPin ? (
          <Pressable accessibilityRole="button" onPress={() => { set('lat', null); set('lng', null); }} hitSlop={8}>
            <Caption className="font-semibold text-danger">{t('wizard.map.clear')}</Caption>
          </Pressable>
        ) : null}
        <Caption>{t('wizard.map.approxNote')}</Caption>
        <FieldError message={err('lat')} />
      </View>

      <OptionSheet
        visible={pickSubCity}
        title={t('wizard.field.subCity')}
        options={cityOptions}
        value={values.sub_city_id || undefined}
        onSelect={(v) => set('sub_city_id', v)}
        onClose={() => setPickSubCity(false)}
        searchPlaceholder={t('wizard.searchSubCity')}
      />
      <MapPicker
        dark={colorScheme === 'dark'}
        visible={pickPin}
        initial={hasPin ? { lat: values.lat as number, lng: values.lng as number } : null}
        onClose={() => setPickPin(false)}
        onPick={(p) => {
          set('lat', p.lat);
          set('lng', p.lng);
          setPickPin(false);
        }}
      />
    </Section>
  );
}

/** Nearby schools, hospitals and markets, each a comma-separated list of names. */
export function NeighborhoodSection({ extras, setExtra }: { extras: Extras; setExtra: (k: keyof Extras, v: string) => void }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  return (
    <Section icon={<Trees size={18} color={colors.brand.primary} strokeWidth={2} />} title={t('wizard.section.neighborhood')} hint={t('wizard.section.neighborhoodHint')}>
      <InputField label={t('wizard.field.nearbySchools')} value={extras.schools} onChangeText={(v) => setExtra('schools', v)} autoCapitalize="words" leftIcon={<GraduationCap size={18} color={colors.ink.muted} strokeWidth={2} />} />
      <InputField label={t('wizard.field.nearbyHospitals')} value={extras.hospitals} onChangeText={(v) => setExtra('hospitals', v)} autoCapitalize="words" leftIcon={<Hospital size={18} color={colors.ink.muted} strokeWidth={2} />} />
      <InputField label={t('wizard.field.nearbyMarkets')} value={extras.markets} onChangeText={(v) => setExtra('markets', v)} autoCapitalize="words" leftIcon={<Store size={18} color={colors.ink.muted} strokeWidth={2} />} />
    </Section>
  );
}

/** Rooms, size and floors. */
export function FeaturesSection({ values, errors, set }: StepProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const err = useFieldError(errors);
  const isLand = values.property_type === 'land';
  const count = (v: string) => Number(v) || 0;
  const [pickFloor, setPickFloor] = useState(false);
  const floors = useMemo(() => floorOptions(), []);
  // Ground floor is the default until the lister picks another.
  const floorValue = values.floor_count.trim() === '' ? '0' : String(Number(values.floor_count));
  useEffect(() => {
    if (values.floor_count.trim() === '') set('floor_count', '0');
  }, [values.floor_count, set]);

  return (
    <Section icon={<Layers size={18} color={colors.brand.primary} strokeWidth={2} />} title={t('wizard.section.features')} hint={t('wizard.section.featuresHint')}>
      {!isLand ? (
        <View className="gap-2">
          <View className="flex-row gap-3">
            <Stepper icon={<Bed size={14} color={colors.ink.secondary} strokeWidth={2} />} label={t('wizard.field.bedrooms')} value={count(values.bedrooms)} onChange={(n) => set('bedrooms', String(n))} />
            <Stepper icon={<Bath size={14} color={colors.ink.secondary} strokeWidth={2} />} label={t('wizard.field.bathrooms')} value={count(values.bathrooms)} onChange={(n) => set('bathrooms', String(n))} />
          </View>
          <FieldError message={err('bedrooms') ?? err('bathrooms')} />
        </View>
      ) : null}

      <View className="gap-2">
        <FieldLabel label={t('wizard.field.floor')} />
        <Pressable accessibilityRole="button" onPress={() => setPickFloor(true)} className={ROW} style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}>
          <View className="flex-row items-center gap-3">
            <Layers size={16} color={colors.ink.muted} strokeWidth={2} />
            <Body className="text-[15px]">{floors.find((o) => o.value === floorValue)?.label}</Body>
          </View>
          <ChevronDown size={18} color={colors.ink.muted} strokeWidth={2} />
        </Pressable>
        <FieldError message={err('floor_count')} />
      </View>

      <InputField
        label={t('wizard.field.area')}
        value={values.area_sqm}
        onChangeText={(v) => set('area_sqm', v.replace(/[^\d.]/g, ''))}
        keyboardType="decimal-pad"
        error={err('area_sqm')}
        leftIcon={<Square size={16} color={colors.ink.muted} strokeWidth={2} />}
      />

      <SwitchRow label={t('wizard.field.furnished')} value={values.is_furnished} onChange={(v) => set('is_furnished', v)} />

      <OptionSheet visible={pickFloor} title={t('wizard.field.floor')} options={floors} value={floorValue} onSelect={(v) => set('floor_count', v)} onClose={() => setPickFloor(false)} />
    </Section>
  );
}

/** Tick what the property has. */
export function AmenitiesStep({ values, set }: StepProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const toggle = (a: (typeof AMENITIES)[number]) =>
    set('amenities', values.amenities.includes(a) ? values.amenities.filter((x) => x !== a) : [...values.amenities, a]);
  return (
    <Section icon={<Sparkles size={18} color={colors.brand.primary} strokeWidth={2} />} title={t('wizard.step.amenities')} hint={t('wizard.hint.amenities')}>
      <View className="flex-row flex-wrap gap-2">
        {AMENITIES.map((a) => (
          <Chip key={a} label={t(`wizard.amenity.${a}` as MessageKey)} active={values.amenities.includes(a)} onPress={() => toggle(a)} />
        ))}
      </View>
    </Section>
  );
}

/** The description. */
export function DescriptionSection({ values, errors, set }: StepProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const err = useFieldError(errors);
  return (
    <Section icon={<Info size={18} color={colors.brand.primary} strokeWidth={2} />} title={t('wizard.field.description')} hint={t('wizard.section.descriptionHint')}>
      <View className="gap-1.5">
        <TextInput
          value={values.description}
          onChangeText={(v) => set('description', v)}
          multiline
          textAlignVertical="top"
          maxLength={LIMITS.maxDescription}
          autoCapitalize="sentences"
          accessibilityLabel={t('wizard.field.description')}
          placeholderTextColor={colors.ink.muted}
          className={cn('min-h-[140px] rounded-field border bg-neutral-bg px-4 py-3 text-[15px] text-ink', errors.description ? 'border-danger' : 'border-card-border')}
        />
        <Caption className="ml-1">
          {t('wizard.field.descriptionHint', { min: LIMITS.minDescription })} ({values.description.trim().length}/{LIMITS.maxDescription})
        </Caption>
        <FieldError message={err('description')} />
      </View>
    </Section>
  );
}
