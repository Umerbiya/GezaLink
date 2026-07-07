import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Check, ChevronRight, MapPin, Minus, Plus } from 'lucide-react-native';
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
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';

import { ListingMediaManager } from '@/components/listing-media-manager';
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
  fetchListingForEdit,
  friendlyListingError,
  submitListingForReview,
  updateListing,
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

const STEPS = [
  { id: 'basics', title: 'Basic Details', subtitle: 'What are you listing?' },
  { id: 'location', title: 'Location', subtitle: 'Where is it located?' },
  { id: 'features', title: 'Features', subtitle: 'Tell us about the property' },
  { id: 'media', title: 'Media & Description', subtitle: 'Add photos and a description' },
];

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
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isEdit = typeof id === 'string' && id.length > 0;

  const [stepIndex, setStepIndex] = useState(0);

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
  const [loadingListing, setLoadingListing] = useState(isEdit);
  const [error, setError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState<'draft' | 'review' | 'save' | null>(null);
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

  // Edit mode: prefill the form from the existing listing.
  useEffect(() => {
    if (!isEdit) return;
    let active = true;
    void (async () => {
      try {
        const l = await fetchListingForEdit(id);
        if (!active || !l) {
          if (active && !l) setError('This listing could not be loaded.');
          return;
        }
        setTitle(l.title);
        setPurpose(l.purpose);
        setPropertyType(l.propertyType);
        setPrice(String(l.price));
        setSubCityId(l.subCityId);
        setDescription(l.description ?? '');
        setBedrooms(l.bedrooms);
        setBathrooms(l.bathrooms);
        setArea(l.areaSqm != null ? String(l.areaSqm) : '');
        setFloorCount(l.floorCount);
        setWoreda(l.woreda ?? '');
        setLocation(l.lat != null && l.lng != null ? { lat: l.lat, lng: l.lng } : null);
        setAmenities({
          hasParking: l.hasParking,
          hasGenerator: l.hasGenerator,
          hasWaterTank: l.hasWaterTank,
          hasElevator: l.hasElevator,
          hasSecurityGuard: l.hasSecurityGuard,
          hasBalconyTerrace: l.hasBalconyTerrace,
          isFurnished: l.isFurnished,
        });
      } catch (err) {
        if (active) setError(friendlyListingError(err));
      } finally {
        if (active) setLoadingListing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isEdit, id]);

  const priceNum = Number(price.replace(/[^0-9.]/g, ''));

  const isStep0Valid = title.trim().length >= 10 && priceNum > 0 && !!propertyType && !!purpose;
  const isStep1Valid = !!subCityId;
  const isStep2Valid = true; 
  const isStep3Valid = true;

  const valid = isStep0Valid && isStep1Valid && isStep2Valid && isStep3Valid;

  const canGoNext = () => {
    if (stepIndex === 0) return isStep0Valid;
    if (stepIndex === 1) return isStep1Valid;
    if (stepIndex === 2) return isStep2Valid;
    return false;
  };

  const handleNext = () => {
    if (canGoNext() && stepIndex < STEPS.length - 1) {
      setStepIndex((s) => s + 1);
    }
  };

  const handleBack = () => {
    if (stepIndex > 0) {
      setStepIndex((s) => s - 1);
    } else {
      router.back();
    }
  };

  const toggleAmenity = (key: AmenityKey) =>
    setAmenities((prev) => ({ ...prev, [key]: !prev[key] }));

  const save = async (mode: 'draft' | 'review') => {
    if (!valid || !subCityId) {
      setError('Fill in all required fields.');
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
        lat: location?.lat,
        lng: location?.lng,
        ...amenities,
      });

      // Upload photos (best-effort): the listing is already created, so a photo
      // failure shouldn't discard the listing — we surface a warning instead.
      let uploadFailures = 0;
      let firstUploadError: string | undefined;
      for (let i = 0; i < photos.length; i++) {
        setStatusMsg(`Uploading photo ${i + 1} of ${photos.length}…`);
        try {
          await uploadListingPhoto(id, photos[i], i === 0, i);
        } catch (err) {
          uploadFailures += 1;
          if (!firstUploadError) {
            firstUploadError =
              err && typeof err === 'object' && 'message' in err
                ? String((err as { message: unknown }).message)
                : 'Unknown error';
          }
        }
      }

      if (mode === 'review') {
        setStatusMsg('Submitting for review…');
        await submitListingForReview(id);
      }
      setSubmitting(null);
      setStatusMsg(undefined);

      const photoNote =
        uploadFailures > 0
          ? `\n\n${uploadFailures} photo(s) failed to upload — you can re-add them later.${firstUploadError ? `\n\nReason: ${firstUploadError}` : ''}`
          : '';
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

  const saveEdit = async () => {
    if (!valid || !subCityId || !isEdit) {
      setError('Fill in all required fields.');
      return;
    }
    setError(undefined);
    setSubmitting('save');
    setStatusMsg('Saving changes…');
    try {
      const newStatus = await updateListing(id, {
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
        lat: location?.lat,
        lng: location?.lng,
        ...amenities,
      });

      // Any newly-picked photos are appended (best-effort, non-primary so the
      // existing cover is preserved).
      let uploadFailures = 0;
      let firstUploadError: string | undefined;
      for (let i = 0; i < photos.length; i++) {
        setStatusMsg(`Uploading photo ${i + 1} of ${photos.length}…`);
        try {
          await uploadListingPhoto(id, photos[i], false, i);
        } catch (err) {
          uploadFailures += 1;
          if (!firstUploadError) {
            firstUploadError =
              err && typeof err === 'object' && 'message' in err
                ? String((err as { message: unknown }).message)
                : 'Unknown error';
          }
        }
      }

      setSubmitting(null);
      setStatusMsg(undefined);

      const photoNote =
        uploadFailures > 0
          ? `\n\n${uploadFailures} photo(s) failed to upload.${firstUploadError ? `\n\nReason: ${firstUploadError}` : ''}`
          : '';
      Alert.alert(
        'Changes saved',
        (newStatus === 'pending_verification'
          ? 'Your edits were submitted. The listing goes back under review and returns live once an admin approves.'
          : 'Your listing was updated.') + photoNote,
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

  const progressPercent = ((stepIndex + 1) / STEPS.length) * 100;
  const progressStyle = useAnimatedStyle(() => ({
    width: withSpring(`${progressPercent}%`, { damping: 15, stiffness: 120 }),
  }));

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="px-4 pb-2 pt-2">
        <View className="flex-row items-center gap-2">
          <IconButton
            accessibilityLabel="Go back"
            onPress={handleBack}
            icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
          />
          <View className="flex-1">
            <Caption className="text-brand-primary uppercase tracking-widest font-bold text-[10px]">
              Step {stepIndex + 1} of {STEPS.length}
            </Caption>
            <Heading level="h3">{isEdit ? 'Edit Listing' : STEPS[stepIndex].title}</Heading>
          </View>
        </View>
        <View className="mt-4 h-1.5 w-full bg-card-border rounded-full overflow-hidden">
          <Animated.View className="h-full bg-brand-primary" style={progressStyle} />
        </View>
        {!isEdit && <Caption className="mt-2 text-ink-secondary">{STEPS[stepIndex].subtitle}</Caption>}
      </View>

      {isEdit && loadingListing ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <KeyboardAvoidingView
          className="flex-1"
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ padding: 20, gap: 24, paddingBottom: 40 }}
          >
            {stepIndex === 0 && (
              <Animated.View className="gap-6">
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
                  label="Listing title"
                  value={title}
                  onChangeText={setTitle}
                  autoCapitalize="sentences"
                />

                <InputField
                  label={purpose === 'rent' ? 'Monthly price (ETB)' : 'Sale price (ETB)'}
                  value={price}
                  onChangeText={setPrice}
                  keyboardType="number-pad"
                />
              </Animated.View>
            )}

            {stepIndex === 1 && (
              <Animated.View className="gap-6">
                <Field label="Subcity">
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

                <Field label="Map location (optional)">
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

                <InputField
                  label="Woreda (optional)"
                  value={woreda}
                  onChangeText={setWoreda}
                  autoCapitalize="words"
                />
              </Animated.View>
            )}

            {stepIndex === 2 && (
              <Animated.View className="gap-6">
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
                      label="Area (sqm)"
                      value={area}
                      onChangeText={setArea}
                      keyboardType="number-pad"
                    />
                  </View>
                </View>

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
              </Animated.View>
            )}

            {stepIndex === 3 && (
              <Animated.View className="gap-6">
                <InputField
                  label="Description"
                  value={description}
                  onChangeText={setDescription}
                  multiline
                  autoCapitalize="sentences"
                />

                <View>
                  {isEdit ? (
                    <>
                      <ListingMediaManager listingId={id} />
                      <Caption className="text-ink-secondary mt-2">
                        Add more photos below — they are appended when you save.
                      </Caption>
                    </>
                  ) : (
                    <Field label="Photos">
                      <Caption className="mb-2 text-ink-secondary">Upload high-quality images to make your listing stand out.</Caption>
                    </Field>
                  )}
                  <PhotoPicker photos={photos} onChange={setPhotos} />
                </View>

                {error ? <Caption className="text-danger mt-2">{error}</Caption> : null}
                {statusMsg ? (
                  <View className="flex-row items-center justify-center gap-2 mt-2">
                    <ActivityIndicator color={colors.brand.primary} />
                    <Caption>{statusMsg}</Caption>
                  </View>
                ) : null}
              </Animated.View>
            )}
          </ScrollView>

          {/* Persistent Footer with Action Buttons */}
          <View
            style={{ paddingBottom: Math.max(insets.bottom, 16) }}
            className="p-4 bg-card-bg border-t border-card-border"
          >
            {stepIndex < STEPS.length - 1 ? (
              <Button
                label="Continue"
                rightIcon={<ChevronRight size={18} color={canGoNext() ? colors.white : colors.ink.muted} strokeWidth={2.4} />}
                onPress={handleNext}
                disabled={!canGoNext()}
              />
            ) : (
              <View className="gap-3">
                {isEdit ? (
                  <Button
                    label="Save changes"
                    leftIcon={<Check size={18} color={colors.white} strokeWidth={2.4} />}
                    loading={submitting === 'save'}
                    disabled={!valid || busy}
                    onPress={saveEdit}
                  />
                ) : (
                  <>
                    <Button
                      label="Submit for review"
                      leftIcon={<Check size={18} color={colors.white} strokeWidth={2.4} />}
                      loading={submitting === 'review'}
                      disabled={!valid || busy}
                      onPress={() => save('review')}
                    />
                    <Button
                      label="Save as draft"
                      variant="secondary"
                      loading={submitting === 'draft'}
                      disabled={!valid || busy}
                      onPress={() => save('draft')}
                    />
                  </>
                )}
              </View>
            )}
          </View>
        </KeyboardAvoidingView>
      )}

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
