import { useRouter } from 'expo-router';
import { ArrowLeft, Check, MapPin, Minus, Plus } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MapPicker } from '@/components/map-picker';
import { PhotoPicker } from '@/components/photo-picker';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { fetchSubCities } from '@/services/supabase/geography-repo';
import { uploadListingPhoto, type LocalPhoto } from '@/services/supabase/media-upload';
import {
  becomeOwner,
  createListing,
  friendlyListingError,
  submitListingForReview,
} from '@/services/supabase/owner-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import {
  PROPERTY_TYPE_OPTIONS,
  type LatLng,
  type ListingPurpose,
  type SubCityOption,
} from '@/types/listing-management';

const AMENITIES = [
  { key: 'hasParking', label: 'Parking' },
  { key: 'hasGenerator', label: 'Generator' },
  { key: 'hasWaterTank', label: 'Water Tank' },
  { key: 'hasElevator', label: 'Elevator' },
  { key: 'hasSecurityGuard', label: 'Security' },
  { key: 'hasBalconyTerrace', label: 'Balcony' },
  { key: 'isFurnished', label: 'Furnished' },
] as const;

type AmenityKey = (typeof AMENITIES)[number]['key'];

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cn(
        'rounded-pill border px-4 py-2',
        active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
      )}
      style={({ pressed }) => (pressed ? { opacity: 0.8 } : undefined)}
    >
      <Caption className={cn('font-semibold', active ? 'text-white' : 'text-ink')}>{label}</Caption>
    </Pressable>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="gap-2">
      <Body className="text-[14px] font-semibold">{label}</Body>
      {children}
    </View>
  );
}

function Stepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-4">
      <IconButton
        accessibilityLabel="Decrease"
        onPress={() => onChange(Math.max(0, value - 1))}
        icon={<Minus size={18} color={colors.ink.DEFAULT} strokeWidth={2} />}
      />
      <Body className="min-w-[24px] text-center text-[16px] font-semibold">{value}</Body>
      <IconButton
        accessibilityLabel="Increase"
        onPress={() => onChange(value + 1)}
        icon={<Plus size={18} color={colors.ink.DEFAULT} strokeWidth={2} />}
      />
    </View>
  );
}

export default function NewListingScreen() {
  const colors = useThemeColors();
  const { colorScheme } = useColorScheme();
  const router = useRouter();

  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState<ListingPurpose>('rent');
  const [propertyType, setPropertyType] = useState('apartment');
  const [price, setPrice] = useState('');
  const [subCityId, setSubCityId] = useState<string | undefined>();
  const [description, setDescription] = useState('');
  const [bedrooms, setBedrooms] = useState(1);
  const [bathrooms, setBathrooms] = useState(1);
  const [area, setArea] = useState('');
  const [floorCount, setFloorCount] = useState(0);
  const [woreda, setWoreda] = useState('');
  const [karta, setKarta] = useState('');
  const [location, setLocation] = useState<LatLng | null>(null);
  const [mapVisible, setMapVisible] = useState(false);
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [amenities, setAmenities] = useState<Record<AmenityKey, boolean>>({
    hasParking: false,
    hasGenerator: false,
    hasWaterTank: false,
    hasElevator: false,
    hasSecurityGuard: false,
    hasBalconyTerrace: false,
    isFurnished: false,
  });

  const [subCities, setSubCities] = useState<SubCityOption[]>([]);
  const [loadingSubCities, setLoadingSubCities] = useState(true);
  const [error, setError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState<'draft' | 'review' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | undefined>();

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const rows = await fetchSubCities();
        if (active) setSubCities(rows);
      } catch {
        if (active) setError('Could not load locations. Check your connection and try again.');
      } finally {
        if (active) setLoadingSubCities(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const priceNum = Number(price.replace(/[^0-9.]/g, ''));
  const valid =
    title.trim().length >= 10 && priceNum > 0 && !!subCityId && !!propertyType && !!purpose;

  const toggleAmenity = (key: AmenityKey) =>
    setAmenities((prev) => ({ ...prev, [key]: !prev[key] }));

  const save = async (mode: 'draft' | 'review') => {
    if (!valid || !subCityId) {
      setError('Fill in the title (10+ chars), price and location.');
      return;
    }
    setError(undefined);
    setSubmitting(mode);
    setStatusMsg('Saving listing…');
    try {
      await becomeOwner(); // idempotent: ensures the caller can self-list
      const id = await createListing({
        title,
        description,
        price: priceNum,
        propertyType,
        purpose,
        subCityId,
        bedrooms,
        bathrooms,
        areaSqm: area ? Number(area.replace(/[^0-9.]/g, '')) : undefined,
        floorCount,
        woreda,
        kartaId: karta,
        lat: location?.lat,
        lng: location?.lng,
        ...amenities,
      });

      // Upload photos (best-effort): the listing is already created, so a photo
      // failure shouldn't discard the listing — we surface a warning instead.
      let uploadFailures = 0;
      for (let i = 0; i < photos.length; i++) {
        setStatusMsg(`Uploading photo ${i + 1} of ${photos.length}…`);
        try {
          await uploadListingPhoto(id, photos[i], i === 0, i);
        } catch {
          uploadFailures += 1;
        }
      }

      if (mode === 'review') {
        setStatusMsg('Submitting for review…');
        await submitListingForReview(id);
      }
      setSubmitting(null);
      setStatusMsg(undefined);

      const photoNote =
        uploadFailures > 0 ? `\n\n${uploadFailures} photo(s) failed to upload — you can re-add them later.` : '';
      Alert.alert(
        mode === 'review' ? 'Submitted for review' : 'Draft saved',
        (mode === 'review'
          ? "We'll review your listing and publish it once it's approved."
          : 'Your listing was saved as a draft. You can submit it for review anytime.') + photoNote,
        [{ text: 'OK', onPress: () => router.replace('/owner') }],
      );
    } catch (err) {
      setSubmitting(null);
      setStatusMsg(undefined);
      setError(friendlyListingError(err));
    }
  };

  const busy = submitting !== null;
  const subCityLabel = useMemo(
    () => subCities.find((s) => s.id === subCityId),
    [subCities, subCityId],
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">New Listing</Heading>
      </View>

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: 40 }}
        >
          <InputField
            label="Listing title"
            value={title}
            onChangeText={setTitle}
            autoCapitalize="sentences"
          />

          <Field label="Purpose">
            <View className="flex-row gap-2">
              <Chip label="For rent" active={purpose === 'rent'} onPress={() => setPurpose('rent')} />
              <Chip label="For sale" active={purpose === 'sale'} onPress={() => setPurpose('sale')} />
            </View>
          </Field>

          <Field label="Property type">
            <View className="flex-row flex-wrap gap-2">
              {PROPERTY_TYPE_OPTIONS.map((opt) => (
                <Chip
                  key={opt.value}
                  label={opt.label}
                  active={propertyType === opt.value}
                  onPress={() => setPropertyType(opt.value)}
                />
              ))}
            </View>
          </Field>

          <InputField
            label={purpose === 'rent' ? 'Monthly price (ETB)' : 'Sale price (ETB)'}
            value={price}
            onChangeText={setPrice}
            keyboardType="number-pad"
          />

          <Field label="Location">
            {loadingSubCities ? (
              <View className="flex-row items-center gap-2 py-2">
                <ActivityIndicator color={colors.brand.primary} />
                <Caption>Loading locations…</Caption>
              </View>
            ) : (
              <View className="flex-row flex-wrap gap-2">
                {subCities.map((s) => (
                  <Chip
                    key={s.id}
                    label={s.subcityName}
                    active={subCityId === s.id}
                    onPress={() => setSubCityId(s.id)}
                  />
                ))}
              </View>
            )}
            {subCityLabel ? (
              <Caption className="ml-1">
                {subCityLabel.subcityName}, {subCityLabel.cityName}
              </Caption>
            ) : null}
          </Field>

          <Field label="Map location — optional">
            <Pressable
              accessibilityRole="button"
              onPress={() => setMapVisible(true)}
              className="flex-row items-center gap-3 rounded-field border border-card-border bg-card-bg px-4 py-3.5"
              style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
            >
              <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
                <MapPin size={18} color={colors.brand.primary} strokeWidth={2} />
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
              {location ? <Check size={18} color={colors.brand.primary} strokeWidth={2.4} /> : null}
            </Pressable>
          </Field>

          {propertyType !== 'land' ? (
            <View className="flex-row justify-between gap-4">
              <Field label="Bedrooms">
                <Stepper value={bedrooms} onChange={setBedrooms} />
              </Field>
              <Field label="Bathrooms">
                <Stepper value={bathrooms} onChange={setBathrooms} />
              </Field>
            </View>
          ) : null}

          <View className="flex-row justify-between gap-4">
            <Field label="Floors">
              <Stepper value={floorCount} onChange={setFloorCount} />
            </Field>
            <View className="flex-1">
              <InputField
                label="Area (sqm) — optional"
                value={area}
                onChangeText={setArea}
                keyboardType="number-pad"
              />
            </View>
          </View>

          <InputField
            label="Woreda — optional"
            value={woreda}
            onChangeText={setWoreda}
            autoCapitalize="words"
          />

          <InputField
            label="Karta / title-deed no. — optional"
            value={karta}
            onChangeText={setKarta}
            autoCapitalize="characters"
          />

          <InputField
            label="Description — optional"
            value={description}
            onChangeText={setDescription}
            multiline
            autoCapitalize="sentences"
          />

          <Field label="Amenities">
            <View className="flex-row flex-wrap gap-2">
              {AMENITIES.map((a) => (
                <Chip
                  key={a.key}
                  label={a.label}
                  active={amenities[a.key]}
                  onPress={() => toggleAmenity(a.key)}
                />
              ))}
            </View>
          </Field>

          <PhotoPicker photos={photos} onChange={setPhotos} />

          {error ? <Caption className="text-danger">{error}</Caption> : null}
          {statusMsg ? (
            <View className="flex-row items-center justify-center gap-2">
              <ActivityIndicator color={colors.brand.primary} />
              <Caption>{statusMsg}</Caption>
            </View>
          ) : null}

          <View className="gap-3">
            <Button
              label="Submit for review"
              size="lg"
              leftIcon={<Check size={18} color={colors.white} strokeWidth={2.4} />}
              loading={submitting === 'review'}
              disabled={!valid || busy}
              onPress={() => save('review')}
            />
            <Button
              label="Save as draft"
              variant="secondary"
              size="lg"
              loading={submitting === 'draft'}
              disabled={!valid || busy}
              onPress={() => save('draft')}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <MapPicker
        visible={mapVisible}
        initial={location}
        dark={colorScheme === 'dark'}
        onClose={() => setMapVisible(false)}
        onPick={(point) => {
          setLocation(point);
          setMapVisible(false);
        }}
      />
    </SafeAreaView>
  );
}
