import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Bath,
  Bed,
  Building2,
  Check,
  CookingPot,
  DollarSign,
  GraduationCap,
  Hospital,
  Info,
  Layers,
  MapPin,
  Minus,
  Percent,
  Plus,
  Sparkles,
  Square,
  Store,
  Trees,
} from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';

import { ListingPhotoManager } from '@/components/listing-photo-manager';
import { MapPicker, type LatLng } from '@/components/map-picker';
import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Screen } from '@/components/ui/screen';
import { Select, type SelectOption } from '@/components/ui/select';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption } from '@/components/ui/typography';
import { VideoSlot } from '@/components/video-slot';
import { cn } from '@/lib/cn';
import { AMENITIES, CONSTRUCTION_STATUS_OPTIONS, PROPERTY_TYPES } from '@/lib/labels';
import { parseMoneyCents, sanitizeMoneyInput } from '@/lib/money';
import { useAuth } from '@/providers/auth-provider';
import { useTheme, useThemeColors } from '@/providers/theme-provider';
import { listCities, listPublicSubCities } from '@/services/applications';
import { clearBrokerDeal, getBrokerListing, upsertBrokerListing } from '@/services/listings';
import type { CityOption, ListingFormValues, ListingVideo, SubCityOption } from '@/types';

const EMPTY: ListingFormValues = {
  title: '',
  property_type: '',
  purpose: 'rent',
  price: '',
  is_negotiable: false,
  subcity_id: '',
  woreda: '',
  description: '',
  bedrooms: '',
  bathrooms: '',
  kitchens: '',
  area_sqm: '',
  floor: '',
  nearby_schools: '',
  nearby_hospitals: '',
  nearby_markets: '',
  amenities: [],
  images: [],
  construction_status: 'ready_to_move',
  lat: null,
  lng: null,
  deal_price: '',
  deal_duration_days: null,
  deal_expires_at: null,
};

// Floor stored as an integer: negatives are basements (B1/B2/B3), 0 is ground (G), 1..n above.
const FLOOR_OPTIONS: SelectOption[] = [
  { value: '-3', label: 'Basement 3 (B3)' },
  { value: '-2', label: 'Basement 2 (B2)' },
  { value: '-1', label: 'Basement 1 (B1)' },
  { value: '0', label: 'Ground floor (G)' },
  ...Array.from({ length: 40 }, (_, i) => ({ value: String(i + 1), label: `Floor ${i + 1}` })),
];

/** Deal-duration presets (days); the server caps a deal at 30 days total. */
const DEAL_DURATION_OPTIONS: { days: number; label: string }[] = [
  { days: 1, label: '24 hours' },
  { days: 3, label: '3 days' },
  { days: 7, label: '7 days' },
  { days: 14, label: '14 days' },
];

/** True when a deal_price/deal_expires_at pair is still in effect. */
function isDealActive(dealPrice: string | number | null, dealExpiresAt: string | null): boolean {
  return dealPrice != null && dealPrice !== '' && !!dealExpiresAt && new Date(dealExpiresAt).getTime() > Date.now();
}

/** Split a comma-separated facility-name field into a trimmed, blank-free list. */
function joinNames(values: string[] | null): string {
  return (values ?? []).join(', ');
}

/** Section wrapper with a title, optional icon, and card surface. */
function Section({
  icon,
  title,
  subtitle,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <View className="gap-4 rounded-card border border-card-border bg-card-bg p-5">
      <View className="flex-row items-center gap-3">
        <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">{icon}</View>
        <View className="flex-1">
          <Body className="text-[15px] font-semibold">{title}</Body>
          {subtitle ? <Caption className="mt-0.5 text-ink-secondary">{subtitle}</Caption> : null}
        </View>
      </View>
      <View className="gap-4">{children}</View>
    </View>
  );
}

/** Compact form-field label rendered above a chip group. */
function FieldLabel({ label, required }: { label: string; required?: boolean }) {
  return (
    <Caption className="font-medium text-ink-secondary">
      {label}
      {required ? <Caption className="text-brand-primary"> *</Caption> : null}
    </Caption>
  );
}

/** Pill used for chip-based single/multi selectors. */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cn(
        'rounded-pill border px-3.5 py-2',
        active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-neutral-bg',
      )}
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      <Caption className={cn('font-semibold', active ? 'text-white' : 'text-ink-secondary')}>{label}</Caption>
    </Pressable>
  );
}

/** Numeric +/- stepper with an inline icon. */
function Stepper({
  icon,
  label,
  value,
  onChange,
  min = 0,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
}) {
  const colors = useThemeColors();
  return (
    <View className="flex-1 rounded-field border border-card-border bg-neutral-bg p-3">
      <View className="mb-2 flex-row items-center gap-2">
        {icon}
        <Caption className="font-medium text-ink-secondary">{label}</Caption>
      </View>
      <View className="flex-row items-center justify-between">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label}`}
          onPress={() => onChange(Math.max(min, value - 1))}
          className="h-9 w-9 items-center justify-center rounded-full border border-card-border bg-card-bg"
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <Minus size={16} color={colors.ink.DEFAULT} strokeWidth={2.4} />
        </Pressable>
        <Body className="text-[17px] font-semibold">{value}</Body>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label}`}
          onPress={() => onChange(value + 1)}
          className="h-9 w-9 items-center justify-center rounded-full border border-card-border bg-card-bg"
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <Plus size={16} color={colors.ink.DEFAULT} strokeWidth={2.4} />
        </Pressable>
      </View>
    </View>
  );
}

export default function ListingForm() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editing = typeof id === 'string';
  const { broker } = useAuth();
  const { isDark } = useTheme();
  const colors = useThemeColors();

  const [form, setForm] = useState<ListingFormValues>(EMPTY);
  const [video, setVideo] = useState<ListingVideo | null>(null);
  const [cities, setCities] = useState<CityOption[]>([]);
  const [allSubcities, setAllSubcities] = useState<SubCityOption[]>([]);
  const [selectedCityId, setSelectedCityId] = useState<string>('');
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [mapVisible, setMapVisible] = useState(false);
  const [dealEnabled, setDealEnabled] = useState(false);
  // Reserves room above the sticky footer so an auto-scrolled focused field
  // doesn't land underneath it — see StickyFormFooter's `onHeightChange` doc.
  const [footerHeight, setFooterHeight] = useState(0);

  const set = (patch: Partial<ListingFormValues>) => setForm((f) => ({ ...f, ...patch }));

  // Load cities and subcities on mount
  useEffect(() => {
    void (async () => {
      const [citiesRes, subCitiesRes] = await Promise.all([listCities(), listPublicSubCities()]);

      const cityList = citiesRes.data ?? [];
      setCities(cityList);
      setAllSubcities(subCitiesRes.data ?? []);

      // Default city: first one named "Addis Ababa", otherwise the first in the list
      if (!editing && cityList.length > 0) {
        const addis = cityList.find((c) => c.name.toLowerCase().includes('addis'));
        setSelectedCityId((addis ?? cityList[0]).id);
      }
    })();
  }, [editing]);

  // Subcities filtered to the selected city
  const filteredSubcities = useMemo<SelectOption[]>(
    () =>
      allSubcities
        .filter((s) => s.city_id === selectedCityId)
        .map((s) => ({ value: s.id, label: s.name })),
    [allSubcities, selectedCityId],
  );

  // When city changes, clear any subcity that no longer belongs to it
  const handleCityChange = (cityId: string) => {
    setSelectedCityId(cityId);
    const subcityStillValid = allSubcities.some(
      (s) => s.city_id === cityId && s.id === form.subcity_id,
    );
    if (!subcityStillValid) {
      set({ subcity_id: '' });
    }
  };

  // Edit mode: prefill form and derive city from the saved subcity
  useEffect(() => {
    if (!editing) return;
    void (async () => {
      const res = await getBrokerListing(id);
      if (res.data) {
        const l = res.data;
        // Only hydrate as an existing deal if it's still active — a lapsed
        // deal_price/deal_expires_at left over on the row should not resurface
        // as "Active until <past date>" on edit.
        const dealActive = isDealActive(l.deal_price, l.deal_expires_at);
        setForm({
          title: l.title,
          property_type: l.property_type,
          purpose: l.purpose,
          price: String(l.price ?? ''),
          is_negotiable: l.is_negotiable ?? false,
          subcity_id: l.subcity_id ?? '',
          woreda: l.woreda ?? '',
          description: l.description ?? '',
          bedrooms: l.bedrooms ? String(l.bedrooms) : '',
          bathrooms: l.bathrooms ? String(l.bathrooms) : '',
          kitchens: l.kitchens != null ? String(l.kitchens) : '',
          area_sqm: l.area_sqm ? String(l.area_sqm) : '',
          floor: l.floor_count != null ? String(l.floor_count) : '',
          nearby_schools: joinNames(l.nearby_schools),
          nearby_hospitals: joinNames(l.nearby_hospitals),
          nearby_markets: joinNames(l.nearby_markets),
          amenities: l.amenities ?? [],
          images: l.images ?? [],
          construction_status: l.construction_status ?? 'ready_to_move',
          lat: (l as any).lat ?? null,
          lng: (l as any).lng ?? null,
          deal_price: dealActive ? String(l.deal_price) : '',
          deal_duration_days: null,
          deal_expires_at: dealActive ? l.deal_expires_at : null,
        });
        setDealEnabled(dealActive);
        setVideo(l.video ?? null);
        // Derive city from the loaded subcity
        if (l.subcity_id) {
          setAllSubcities((prev) => {
            const match = prev.find((s) => s.id === l.subcity_id);
            if (match) setSelectedCityId(match.city_id);
            return prev;
          });
        }
      }
      setLoading(false);
    })();
  }, [editing, id]);

  // When allSubcities loads AFTER the edit form, sync the city selection
  useEffect(() => {
    if (!editing || !form.subcity_id || selectedCityId) return;
    const match = allSubcities.find((s) => s.id === form.subcity_id);
    if (match) queueMicrotask(() => setSelectedCityId(match.city_id));
  }, [allSubcities, editing, form.subcity_id, selectedCityId]);

  const location: LatLng | null =
    form.lat !== null && form.lng !== null ? { lat: form.lat, lng: form.lng } : null;

  const isResidential = form.property_type !== 'land';
  const bedroomsNum = Number(form.bedrooms || 0);
  const bathroomsNum = Number(form.bathrooms || 0);
  const kitchensNum = Number(form.kitchens || 0);

  // Integer cents, never a float — this is the asking price a deal price is
  // validated against and the figure the listing is published with (audit B1).
  const priceCents = parseMoneyCents(form.price) ?? 0;
  const dealPriceCents = parseMoneyCents(form.deal_price) ?? 0;
  // A deal is only actually submitted once the broker picks a duration (new deal)
  // or the listing already has one running (edit mode, shown as "Active until …").
  // The actual expiry timestamp is computed at submit time — Date.now() must
  // never be read during render.
  const hasDealExpiry = form.deal_duration_days != null || (!!form.deal_expires_at && form.deal_duration_days == null);
  const dealPriceInvalid =
    dealEnabled && form.deal_price.trim().length > 0 && !(dealPriceCents > 0 && dealPriceCents < priceCents);
  const dealMissingInput = dealEnabled && !(dealPriceCents > 0 && dealPriceCents < priceCents && hasDealExpiry);
  const dealError = dealPriceInvalid
    ? 'Deal price must be a positive number below the asking price.'
    : dealEnabled && dealPriceCents > 0 && !hasDealExpiry
      ? 'Choose how long the deal should run.'
      : undefined;

  /** Computed only from an event handler (save) — never during render. */
  const computeDealExpiresAt = (): string | null =>
    form.deal_duration_days != null
      ? new Date(Date.now() + form.deal_duration_days * 24 * 60 * 60 * 1000).toISOString()
      : form.deal_expires_at;

  const valid =
    form.images.length > 0 &&
    form.title.trim().length >= 5 &&
    !!form.property_type &&
    priceCents > 0 &&
    !!form.subcity_id &&
    form.description.trim().length > 0 &&
    !dealMissingInput;

  const save = async () => {
    setError(undefined);
    setSaving(true);
    const payload: ListingFormValues = {
      ...form,
      deal_price: dealEnabled ? form.deal_price : '',
      deal_expires_at: dealEnabled ? computeDealExpiresAt() : null,
    };
    const res = await upsertBrokerListing(editing ? id : null, payload);
    setSaving(false);
    if (res.error || !res.data) return setError(res.error ?? 'Could not save the listing.');
    Alert.alert(
      'Saved',
      res.data.status === 'active'
        ? 'Listing published successfully.'
        : "Listing submitted for review. You'll be notified when approved.",
    );
    router.back();
  };

  const endDealNow = async () => {
    if (!editing) return;
    const res = await clearBrokerDeal(id);
    if (res.error) {
      setError(res.error);
      return;
    }
    setDealEnabled(false);
    set({ deal_price: '', deal_duration_days: null, deal_expires_at: null });
  };

  if (loading) return <LoadingScreen />;

  return (
    <Screen edges="none">
      <Header title={editing ? 'Edit Listing' : 'New Listing'} />
      <FormScrollView
        style={{ flex: 1 }}
        // `bottomOffset` is what actually keeps a scrolled-to field clear of the
        // sticky footer (it's the target gap above the keyboard); `extraKeyboardSpace`
        // has to match so the ScrollView has enough scrollable room to reach that
        // position.
        bottomOffset={footerHeight + 16}
        extraKeyboardSpace={footerHeight + 16}
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 24 }}
      >
        {/* Photos & video */}
        <Section
          icon={<Sparkles size={18} color={colors.brand.primary} strokeWidth={2} />}
          title="Photos & video"
          subtitle="High-quality photos help your listing stand out. The first photo becomes the cover."
        >
          <View className="flex-row flex-wrap gap-2">
            <VideoSlot listingId={editing ? id : null} value={video} onChange={setVideo} />
          </View>
          <ListingPhotoManager
            folder="listings"
            value={form.images}
            onChange={(imgs) => set({ images: imgs })}
            max={10}
          />
        </Section>

        {/* Basic information */}
        <Section
          icon={<Building2 size={18} color={colors.brand.primary} strokeWidth={2} />}
          title="Basic information"
          subtitle="The essentials that tenants and buyers see first."
        >
          <View className="gap-2">
            <FieldLabel label="Listing type" required />
            <View className="flex-row gap-2">
              <Chip label="For rent" active={form.purpose === 'rent'} onPress={() => set({ purpose: 'rent' })} />
              <Chip label="For sale" active={form.purpose === 'sale'} onPress={() => set({ purpose: 'sale' })} />
            </View>
          </View>

          <View className="gap-2">
            <FieldLabel label="Property type" required />
            <View className="flex-row flex-wrap gap-2">
              {PROPERTY_TYPES.map((opt) => (
                <Chip
                  key={opt.value}
                  label={opt.label}
                  active={form.property_type === opt.value}
                  onPress={() => set({ property_type: opt.value })}
                />
              ))}
            </View>
          </View>

          <Input
            label="Title"
            required
            value={form.title}
            onChangeText={(v) => set({ title: v })}
            placeholder="e.g. Spacious 3BR Apartment in Bole"
          />

          <View className="gap-2">
            <Input
              label="Price (ETB)"
              required
              value={form.price}
              onChangeText={(v) => set({ price: sanitizeMoneyInput(v) })}
              keyboardType="numeric"
              leftIcon={<DollarSign size={16} color={colors.ink.muted} strokeWidth={2} />}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => set({ is_negotiable: !form.is_negotiable })}
              className="flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3"
            >
              <View className="flex-1">
                <Body className="text-[14px] font-medium">Price is negotiable</Body>
                <Caption className="text-ink-secondary">Buyers can make an offer below asking price</Caption>
              </View>
              <Switch
                value={form.is_negotiable}
                onValueChange={(v) => set({ is_negotiable: v })}
                trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                thumbColor={colors.white}
              />
            </Pressable>
          </View>

          {/* Limited-time price drop ("Deal") */}
          <View className="gap-2">
            <Pressable
              accessibilityRole="button"
              onPress={() => setDealEnabled((v) => !v)}
              className="flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3"
            >
              <View className="flex-1">
                <Body className="text-[14px] font-medium">Limited-time price drop</Body>
                <Caption className="text-ink-secondary">Show a discounted price that expires automatically</Caption>
              </View>
              <Switch
                value={dealEnabled}
                onValueChange={setDealEnabled}
                trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                thumbColor={colors.white}
              />
            </Pressable>

            {dealEnabled ? (
              <View className="gap-2 rounded-field border border-card-border bg-neutral-bg p-3">
                <Input
                  label="Deal price (ETB)"
                  value={form.deal_price}
                  onChangeText={(v) => set({ deal_price: sanitizeMoneyInput(v) })}
                  keyboardType="numeric"
                  leftIcon={<Percent size={16} color={colors.ink.muted} strokeWidth={2} />}
                />
                {form.deal_expires_at && form.deal_duration_days == null ? (
                  <View className="flex-row items-center justify-between">
                    <Caption className="text-ink-secondary">
                      Active until {new Date(form.deal_expires_at).toLocaleString()}
                    </Caption>
                    <Pressable accessibilityRole="button" onPress={() => void endDealNow()}>
                      <Caption className="font-semibold text-danger">End deal now</Caption>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <FieldLabel label="Runs for" required />
                    <View className="flex-row flex-wrap gap-2">
                      {DEAL_DURATION_OPTIONS.map((opt) => (
                        <Chip
                          key={opt.days}
                          label={opt.label}
                          active={form.deal_duration_days === opt.days}
                          onPress={() => set({ deal_duration_days: opt.days })}
                        />
                      ))}
                    </View>
                  </>
                )}
                {dealError ? <Caption className="text-danger">{dealError}</Caption> : null}
              </View>
            ) : null}
          </View>

          <Select
            label="Construction status"
            required
            placeholder="Select status"
            value={form.construction_status}
            options={CONSTRUCTION_STATUS_OPTIONS}
            onChange={(v) => set({ construction_status: v as ListingFormValues['construction_status'] })}
          />
        </Section>

        {/* Location */}
        <Section
          icon={<MapPin size={18} color={colors.brand.primary} strokeWidth={2} />}
          title="Location"
          subtitle="Help buyers find your property."
        >
          <View className="gap-2">
            <FieldLabel label="City" required />
            <View className="flex-row flex-wrap gap-2">
              {cities.map((c) => (
                <Chip key={c.id} label={c.name} active={selectedCityId === c.id} onPress={() => handleCityChange(c.id)} />
              ))}
            </View>
          </View>

          <Select
            label="SubCity"
            required
            placeholder={selectedCityId ? 'Select subcity' : 'Select a city first'}
            value={form.subcity_id || null}
            options={filteredSubcities}
            onChange={(v) => set({ subcity_id: v })}
          />

          <View className="gap-2">
            <FieldLabel label="Map location (optional)" />
            <Pressable
              accessibilityRole="button"
              onPress={() => setMapVisible(true)}
              className="flex-row items-center gap-3 rounded-field border border-card-border bg-neutral-bg px-4 py-3.5"
              style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
            >
              <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
                <MapPin size={18} color={colors.brand.primary} strokeWidth={2} />
              </View>
              <View className="flex-1">
                <Body className="text-[14px] font-medium">{location ? 'Location pinned' : 'Pin on map'}</Body>
                <Caption className="mt-0.5 text-ink-secondary">
                  {location
                    ? `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`
                    : 'Tap to set the exact spot for the map & search'}
                </Caption>
              </View>
              {location ? <Check size={18} color={colors.brand.primary} strokeWidth={2.4} /> : null}
            </Pressable>
          </View>

          <Input label="Woreda (optional)" value={form.woreda} onChangeText={(v) => set({ woreda: v })} />
        </Section>

        {/* Property features */}
        <Section
          icon={<Layers size={18} color={colors.brand.primary} strokeWidth={2} />}
          title="Property features"
          subtitle="Rooms, size, and floor details."
        >
          {isResidential ? (
            <View className="flex-row gap-3">
              <Stepper
                icon={<Bed size={14} color={colors.ink.secondary} strokeWidth={2} />}
                label="Bedrooms"
                value={bedroomsNum}
                onChange={(n) => set({ bedrooms: String(n) })}
              />
              <Stepper
                icon={<Bath size={14} color={colors.ink.secondary} strokeWidth={2} />}
                label="Bathrooms"
                value={bathroomsNum}
                onChange={(n) => set({ bathrooms: String(n) })}
              />
              <Stepper
                icon={<CookingPot size={14} color={colors.ink.secondary} strokeWidth={2} />}
                label="Kitchens"
                value={kitchensNum}
                onChange={(n) => set({ kitchens: String(n) })}
              />
            </View>
          ) : null}

          <Select
            label="Floor"
            placeholder="Select floor"
            value={form.floor || null}
            options={FLOOR_OPTIONS}
            onChange={(v) => set({ floor: v })}
          />

          <Input
            label="Size (sqm)"
            value={form.area_sqm}
            onChangeText={(v) => set({ area_sqm: v.replace(/[^0-9.]/g, '') })}
            keyboardType="numeric"
            leftIcon={<Square size={16} color={colors.ink.muted} strokeWidth={2} />}
          />
        </Section>

        {/* Amenities */}
        <Section
          icon={<Sparkles size={18} color={colors.brand.primary} strokeWidth={2} />}
          title="Amenities"
          subtitle="Select all the features your property offers."
        >
          <View className="flex-row flex-wrap gap-2">
            {AMENITIES.map((a) => (
              <Chip
                key={a}
                label={a}
                active={form.amenities.includes(a)}
                onPress={() =>
                  set({
                    amenities: form.amenities.includes(a)
                      ? form.amenities.filter((x) => x !== a)
                      : [...form.amenities, a],
                  })
                }
              />
            ))}
          </View>
        </Section>

        {/* Neighborhood */}
        <Section
          icon={<Trees size={18} color={colors.brand.primary} strokeWidth={2} />}
          title="Neighborhood"
          subtitle="Name nearby schools, hospitals, and markets — separate each with a comma."
        >
          <View className="gap-3">
            <Input
              label="Nearby schools"
              value={form.nearby_schools}
              onChangeText={(v) => set({ nearby_schools: v })}
              autoCapitalize="words"
              leftIcon={<GraduationCap size={16} color={colors.ink.muted} strokeWidth={2} />}
            />
            <Input
              label="Nearby hospitals"
              value={form.nearby_hospitals}
              onChangeText={(v) => set({ nearby_hospitals: v })}
              autoCapitalize="words"
              leftIcon={<Hospital size={16} color={colors.ink.muted} strokeWidth={2} />}
            />
            <Input
              label="Nearby markets"
              value={form.nearby_markets}
              onChangeText={(v) => set({ nearby_markets: v })}
              autoCapitalize="words"
              leftIcon={<Store size={16} color={colors.ink.muted} strokeWidth={2} />}
            />
          </View>
        </Section>

        {/* Description */}
        <Section
          icon={<Info size={18} color={colors.brand.primary} strokeWidth={2} />}
          title="Description"
          subtitle="Highlight what makes this property special."
        >
          <Input
            label="Description"
            required
            value={form.description}
            onChangeText={(v) => set({ description: v })}
            multiline
          />
        </Section>

        {error ? (
          <View className="rounded-field border border-danger bg-danger-bg px-4 py-3">
            <Caption className="text-danger">{error}</Caption>
          </View>
        ) : null}
        {broker?.tier === 'standard' ? (
          <Caption>
            Standard broker listings go to Pending Approval until your SubCity Admin reviews them.
          </Caption>
        ) : null}
      </FormScrollView>

      <StickyFormFooter
        className="border-t border-card-border bg-card-bg px-4 pt-4"
        onHeightChange={setFooterHeight}
      >
        <Button
          label={editing ? 'Save Changes' : 'Publish Listing'}
          size="lg"
          loading={saving}
          disabled={!valid}
          onPress={save}
        />
      </StickyFormFooter>

      {/* Full-screen map picker modal */}
      <MapPicker
        visible={mapVisible}
        initial={location}
        dark={isDark}
        onClose={() => setMapVisible(false)}
        onPick={(point) => {
          set({ lat: point.lat, lng: point.lng });
          setMapVisible(false);
        }}
      />
    </Screen>
  );
}
