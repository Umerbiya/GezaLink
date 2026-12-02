import { Map as MapIcon, MapPin } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, Switch, TextInput, View } from 'react-native';

import { Chip, FieldError, FieldLabel, OptionSheet, Section } from '@/components/lister/form-bits';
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

/** Step 1: what is being listed. */
export function PurposeStep({ values, errors, set }: StepProps) {
  const { t } = useTranslation();
  const err = useFieldError(errors);
  return (
    <Section title={t('wizard.step.purpose')} hint={t('wizard.hint.purpose')}>
      <View className="gap-2">
        <FieldLabel label={t('wizard.field.purpose')} required />
        <View className="flex-row flex-wrap gap-2">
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
    </Section>
  );
}

/** Step 2: where. The pin is optional and shown to seekers only as an approximate area. */
export function LocationStep({ values, errors, set, subCities }: StepProps & { subCities: SubCityOption[] }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const err = useFieldError(errors);
  const [pickSubCity, setPickSubCity] = useState(false);
  const [pickPin, setPickPin] = useState(false);

  const options = useMemo(
    () => subCities.map((s) => ({ value: s.id, label: s.subcityName, subtitle: s.cityName })),
    [subCities],
  );
  const selected = subCities.find((s) => s.id === values.sub_city_id);
  const hasPin = values.lat !== null && values.lng !== null;

  return (
    <Section title={t('wizard.step.location')} hint={t('wizard.hint.location')}>
      <View className="gap-2">
        <FieldLabel label={t('wizard.field.subCity')} required />
        <Pressable
          accessibilityRole="button"
          onPress={() => setPickSubCity(true)}
          className={cn('h-14 flex-row items-center justify-between rounded-field border bg-card-bg px-4', errors.sub_city_id ? 'border-danger' : 'border-card-border')}
        >
          <Body className={selected ? 'text-ink' : 'text-ink-muted'}>
            {selected ? `${selected.subcityName}, ${selected.cityName}` : t('wizard.subCityPlaceholder')}
          </Body>
        </Pressable>
        <FieldError message={err('sub_city_id')} />
      </View>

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
        >
          {hasPin ? <MapPin size={20} color={colors.brand.primary} strokeWidth={2} /> : <MapIcon size={20} color={colors.ink.muted} strokeWidth={2} />}
          <View className="flex-1">
            <Body className="text-[15px] font-medium">{hasPin ? t('wizard.map.change') : t('wizard.map.open')}</Body>
            <Caption>{hasPin ? t('wizard.map.set') : t('wizard.map.unset')}</Caption>
          </View>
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
        options={options}
        value={values.sub_city_id || undefined}
        onSelect={(v) => set('sub_city_id', v)}
        onClose={() => setPickSubCity(false)}
        searchPlaceholder={t('wizard.searchSubCity')}
      />
      <MapPicker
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

/** Step 3: the words and the numbers. */
export function DetailsStep({ values, errors, set }: StepProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const err = useFieldError(errors);
  const isLand = values.property_type === 'land';
  const num = (v: string) => v.replace(/[^\d.]/g, '');

  return (
    <Section title={t('wizard.step.details')} hint={t('wizard.hint.details')}>
      <View>
        <InputField label={t('wizard.field.title')} value={values.title} onChangeText={(v) => set('title', v)} maxLength={LIMITS.maxTitle} error={err('title')} autoCapitalize="sentences" />
        <Caption className="ml-1 mt-1.5">{t('wizard.field.titleHint', { min: LIMITS.minTitle })}</Caption>
      </View>

      <View className="gap-1.5">
        <FieldLabel label={t('wizard.field.description')} required />
        <TextInput
          value={values.description}
          onChangeText={(v) => set('description', v)}
          multiline
          textAlignVertical="top"
          maxLength={LIMITS.maxDescription}
          autoCapitalize="sentences"
          accessibilityLabel={t('wizard.field.description')}
          placeholderTextColor={colors.ink.muted}
          className={cn('min-h-[140px] rounded-field border bg-card-bg px-4 py-3 text-[15px] text-ink', errors.description ? 'border-danger' : 'border-card-border')}
        />
        <Caption className="ml-1">
          {t('wizard.field.descriptionHint', { min: LIMITS.minDescription })} ({values.description.trim().length}/{LIMITS.maxDescription})
        </Caption>
        <FieldError message={err('description')} />
      </View>

      {!isLand ? (
        <View className="flex-row gap-3">
          <View className="flex-1">
            <InputField label={t('wizard.field.bedrooms')} value={values.bedrooms} onChangeText={(v) => set('bedrooms', v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={2} error={err('bedrooms')} />
          </View>
          <View className="flex-1">
            <InputField label={t('wizard.field.bathrooms')} value={values.bathrooms} onChangeText={(v) => set('bathrooms', v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={2} error={err('bathrooms')} />
          </View>
        </View>
      ) : null}

      <View className="flex-row gap-3">
        <View className="flex-1">
          <InputField label={t('wizard.field.area')} value={values.area_sqm} onChangeText={(v) => set('area_sqm', num(v))} keyboardType="decimal-pad" error={err('area_sqm')} />
        </View>
        <View className="flex-1">
          <InputField label={t('wizard.field.floors')} value={values.floor_count} onChangeText={(v) => set('floor_count', v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={3} error={err('floor_count')} />
        </View>
      </View>

      <View className="flex-row items-center justify-between">
        <Body className="text-[15px] font-medium">{t('wizard.field.furnished')}</Body>
        <Switch value={values.is_furnished} onValueChange={(v) => set('is_furnished', v)} trackColor={{ true: colors.brand.primary }} accessibilityLabel={t('wizard.field.furnished')} />
      </View>

      <View className="gap-2">
        <FieldLabel label={t('wizard.field.construction')} />
        <View className="flex-row flex-wrap gap-2">
          {CONSTRUCTION_STATUSES.map((c) => (
            <Chip key={c} label={t(`wizard.construction.${c}` as MessageKey)} active={values.construction_status === c} onPress={() => set('construction_status', c)} />
          ))}
        </View>
      </View>
    </Section>
  );
}

/** Step 4: tick what the property has. */
export function AmenitiesStep({ values, set }: StepProps) {
  const { t } = useTranslation();
  const toggle = (a: (typeof AMENITIES)[number]) =>
    set('amenities', values.amenities.includes(a) ? values.amenities.filter((x) => x !== a) : [...values.amenities, a]);
  return (
    <Section title={t('wizard.step.amenities')} hint={t('wizard.hint.amenities')}>
      <View className="flex-row flex-wrap gap-2">
        {AMENITIES.map((a) => (
          <Chip key={a} label={t(`wizard.amenity.${a}` as MessageKey)} active={values.amenities.includes(a)} onPress={() => toggle(a)} />
        ))}
      </View>
    </Section>
  );
}

/** Step 6: the price and when it is available. */
export function PriceStep({ values, errors, set }: StepProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const err = useFieldError(errors);
  return (
    <Section title={t('wizard.step.price')} hint={t('wizard.hint.price')}>
      <InputField
        label={values.purpose === 'sale' ? t('wizard.field.priceSale') : t('wizard.field.priceRent')}
        value={values.price}
        onChangeText={(v) => set('price', v.replace(/[^\d.,]/g, ''))}
        keyboardType="decimal-pad"
        error={err('price')}
      />
      <View className="flex-row items-center justify-between">
        <Body className="flex-1 pr-3 text-[15px] font-medium">{t('wizard.field.negotiable')}</Body>
        <Switch value={values.is_negotiable} onValueChange={(v) => set('is_negotiable', v)} trackColor={{ true: colors.brand.primary }} accessibilityLabel={t('wizard.field.negotiable')} />
      </View>
      <View>
        <InputField
          label={t('wizard.field.availability')}
          value={values.available_from}
          onChangeText={(v) => set('available_from', v.replace(/[^\d-]/g, '').slice(0, 10))}
          keyboardType="numbers-and-punctuation"
          maxLength={10}
          error={errors.available_from ? t('wizard.error.date') : undefined}
        />
        <Caption className="ml-1 mt-1.5">{t('wizard.field.availabilityHint')}</Caption>
      </View>
    </Section>
  );
}
