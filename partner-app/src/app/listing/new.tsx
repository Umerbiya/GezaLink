import { useLocalSearchParams, useRouter } from 'expo-router';
import { Check, MapPin } from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View, Switch } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MapPicker, type LatLng } from '@/components/map-picker';
import { Button } from '@/components/ui/button';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Select, type SelectOption } from '@/components/ui/select';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption } from '@/components/ui/typography';
import { PhotoStrip } from '@/components/upload-field';
import { VideoSlot } from '@/components/video-slot';
import { cn } from '@/lib/cn';
import { AMENITIES, CONSTRUCTION_STATUS_OPTIONS, PROPERTY_TYPES } from '@/lib/labels';
import { useAuth } from '@/providers/auth-provider';
import { useTheme } from '@/providers/theme-provider';
import { listCities, listPublicSubCities } from '@/services/applications';
import { getBrokerListing, upsertBrokerListing } from '@/services/listings';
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
  area_sqm: '',
  floor: '',
  amenities: [],
  images: [],
  construction_status: 'ready_to_move',
  lat: null,
  lng: null,
};

export default function ListingForm() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editing = typeof id === 'string';
  const { broker } = useAuth();
  const { isDark } = useTheme();

  const [form, setForm] = useState<ListingFormValues>(EMPTY);
  const [video, setVideo] = useState<ListingVideo | null>(null);
  const [cities, setCities] = useState<CityOption[]>([]);
  const [allSubcities, setAllSubcities] = useState<SubCityOption[]>([]);
  const [selectedCityId, setSelectedCityId] = useState<string>('');
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [mapVisible, setMapVisible] = useState(false);
  const insets = useSafeAreaInsets();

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
          area_sqm: l.area_sqm ? String(l.area_sqm) : '',
          floor: l.floor_count ? String(l.floor_count) : '',
          amenities: l.amenities ?? [],
          images: l.images ?? [],
          construction_status: l.construction_status ?? 'ready_to_move',
          lat: (l as any).lat ?? null,
          lng: (l as any).lng ?? null,
        });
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
    if (match) setSelectedCityId(match.city_id);
  }, [allSubcities, editing, form.subcity_id, selectedCityId]);

  const location: LatLng | null =
    form.lat !== null && form.lng !== null ? { lat: form.lat, lng: form.lng } : null;

  const cityOptions = useMemo<SelectOption[]>(
    () => cities.map((c) => ({ value: c.id, label: c.name })),
    [cities],
  );

  const isResidential = ['apartment', 'house', 'condo'].includes(form.property_type);
  const valid =
    form.images.length > 0 &&
    form.title.trim().length >= 5 &&
    !!form.property_type &&
    Number(form.price) > 0 &&
    !!form.subcity_id &&
    form.description.trim().length > 0;

  const save = async () => {
    setError(undefined);
    setSaving(true);
    const res = await upsertBrokerListing(editing ? id : null, form);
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

  if (loading) return <LoadingScreen />;

  return (
    <Screen edges="none">
      <Header title={editing ? 'Edit Listing' : 'New Listing'} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
        className="flex-1"
      >
        <ScrollView
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(20, insets.bottom + 20), gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Video + Photos — video slot renders first in the same gallery grid. */}
          <View className="gap-2">
            <Caption className="font-medium text-ink-secondary">
              Photos <Caption className="text-brand-primary">*</Caption>{' '}
              <Caption>(up to 10) · Video (optional, 1 max)</Caption>
            </Caption>
            <View className="flex-row flex-wrap gap-2">
              <VideoSlot listingId={editing ? id : null} value={video} onChange={setVideo} />
            </View>
            <PhotoStrip
              folder="listings"
              value={form.images}
              onChange={(imgs) => set({ images: imgs })}
              max={10}
            />
          </View>

          <Input
            label="Title"
            required
            value={form.title}
            onChangeText={(v) => set({ title: v })}
            placeholder="e.g. Spacious 3BR Apartment in Bole"
          />

          <Select
            label="Property Type"
            required
            placeholder="Select type"
            value={form.property_type || null}
            options={PROPERTY_TYPES}
            onChange={(v) => set({ property_type: v })}
          />

          <Select
            label="Construction Status"
            required
            placeholder="Select status"
            value={form.construction_status}
            options={CONSTRUCTION_STATUS_OPTIONS}
            onChange={(v) =>
              set({ construction_status: v as ListingFormValues['construction_status'] })
            }
          />

          {/* Listing type */}
          <Select
            label="Listing Type"
            required
            value={form.purpose}
            options={[
              { value: 'rent', label: 'For Rent' },
              { value: 'sale', label: 'For Sale' },
            ]}
            onChange={(v) => set({ purpose: v as 'rent' | 'sale' })}
          />

          {/* Price + Negotiable */}
          <View className="flex-row items-center gap-3">
            <View className="flex-1">
              <Input
                label="Price (ETB)"
                required
                value={form.price}
                onChangeText={(v) => set({ price: v.replace(/[^0-9.]/g, '') })}
                keyboardType="numeric"
              />
            </View>
            <View className="items-center justify-center pt-5">
              <Caption className="font-medium text-ink-secondary mb-1">Negotiable</Caption>
              <Switch
                value={form.is_negotiable}
                onValueChange={(v) => set({ is_negotiable: v })}
              />
            </View>
          </View>

          {/* City → SubCity cascade */}
          <Select
            label="City"
            required
            placeholder="Select city"
            value={selectedCityId || null}
            options={cityOptions}
            onChange={handleCityChange}
          />

          <Select
            label="SubCity"
            required
            placeholder={selectedCityId ? 'Select subcity' : 'Select a city first'}
            value={form.subcity_id || null}
            options={filteredSubcities}
            onChange={(v) => set({ subcity_id: v })}
          />

          <Input
            label="Woreda"
            value={form.woreda}
            onChangeText={(v) => set({ woreda: v })}
          />

          {/* Map location picker */}
          <View className="gap-1.5">
            <Caption className="font-medium text-ink-secondary">Map Location (optional)</Caption>
            <Pressable
              accessibilityRole="button"
              onPress={() => setMapVisible(true)}
              className="flex-row items-center gap-3 rounded-field border border-card-border bg-card-bg px-4 py-3.5 active:opacity-70"
            >
              <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
                <MapPin size={18} color="#22C55E" strokeWidth={2} />
              </View>
              <View className="flex-1">
                <Body className="text-[14px] font-medium">
                  {location ? 'Location pinned' : 'Pin on map'}
                </Body>
                <Caption className="mt-0.5">
                  {location
                    ? `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`
                    : 'Tap to set the exact spot for the map & search'}
                </Caption>
              </View>
              {location ? <Check size={18} color="#22C55E" strokeWidth={2.4} /> : null}
            </Pressable>
          </View>

          <Input
            label="Description"
            required
            value={form.description}
            onChangeText={(v) => set({ description: v })}
            multiline
          />

          {/* Bedrooms / Bathrooms (residential only) */}
          {isResidential ? (
            <View className="flex-row gap-3">
              <Input
                containerClassName="flex-1"
                label="Bedrooms"
                value={form.bedrooms}
                onChangeText={(v) => set({ bedrooms: v.replace(/[^0-9]/g, '') })}
                keyboardType="number-pad"
              />
              <Input
                containerClassName="flex-1"
                label="Bathrooms"
                value={form.bathrooms}
                onChangeText={(v) => set({ bathrooms: v.replace(/[^0-9]/g, '') })}
                keyboardType="number-pad"
              />
            </View>
          ) : null}

          <View className="flex-row gap-3">
            <Input
              containerClassName="flex-1"
              label="Size (sqm)"
              value={form.area_sqm}
              onChangeText={(v) => set({ area_sqm: v.replace(/[^0-9.]/g, '') })}
              keyboardType="numeric"
            />
            <Input
              containerClassName="flex-1"
              label="Floor"
              value={form.floor}
              onChangeText={(v) => set({ floor: v.replace(/[^0-9]/g, '') })}
              keyboardType="number-pad"
            />
          </View>

          {/* Amenities */}
          <View className="gap-2">
            <Caption className="font-medium text-ink-secondary">Amenities</Caption>
            <View className="flex-row flex-wrap gap-2">
              {AMENITIES.map((a) => {
                const on = form.amenities.includes(a);
                return (
                  <Pressable
                    key={a}
                    onPress={() =>
                      set({
                        amenities: on
                          ? form.amenities.filter((x) => x !== a)
                          : [...form.amenities, a],
                      })
                    }
                    className={cn(
                      'rounded-pill border px-3 py-2',
                      on ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg',
                    )}
                  >
                    <Caption className={cn('font-medium', on ? 'text-brand-dark' : 'text-ink-secondary')}>
                      {a}
                    </Caption>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {error ? <Caption className="text-danger">{error}</Caption> : null}
          {broker?.tier === 'standard' ? (
            <Caption>
              Standard broker listings go to Pending Approval until your SubCity Admin reviews them.
            </Caption>
          ) : null}

          <Button
            label={editing ? 'Save Changes' : 'Publish Listing'}
            size="lg"
            loading={saving}
            disabled={!valid}
            onPress={save}
          />
        </ScrollView>
      </KeyboardAvoidingView>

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
