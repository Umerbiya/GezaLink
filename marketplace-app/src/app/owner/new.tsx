import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  Bath,
  Bed,
  Building2,
  Check,
  ChevronDown,
  CookingPot,
  DollarSign,
  GraduationCap,
  HardHat,
  Hospital,
  Info,
  Layers,
  MapPin,
  Minus,
  Percent,
  Plus,
  Send,
  Sparkles,
  Square,
  Store,
  Trees,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ListingMediaManager } from '@/components/listing-media-manager';
import { MapPicker } from '@/components/map-picker';
import { PhotoPicker } from '@/components/photo-picker';
import { VideoSlot } from '@/components/video-slot';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { InputField } from '@/components/ui/input-field';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useBrokerOwnerGuard } from '@/hooks/use-broker-owner-guard';
import { cn } from '@/lib/cn';
import { formatFloor } from '@/lib/format';
import { isDiscountActive } from '@/services/listings';
import { fetchSubCities } from '@/services/supabase/geography-repo';
import { uploadListingPhoto, type LocalPhoto } from '@/services/supabase/media-upload';
import { getListingVideo, type ListingVideo } from '@/services/supabase/video-upload';
import {
  becomeOwner,
  clearDiscount,
  createListing,
  fetchListingForEdit,
  friendlyListingError,
  submitListingForReview,
  updateListing,
} from '@/services/supabase/owner-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import {
  CONSTRUCTION_STATUS_OPTIONS,
  PROPERTY_TYPE_OPTIONS,
  type CityOption,
  type ConstructionStatus,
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

// Floor levels stored as an integer: negatives are basements (B1/B2/B3), 0 is ground (G),
// 1..n above. Values line up with `formatFloor` used on the listing detail screen.
const FLOOR_OPTIONS: { value: string; label: string }[] = [
  { value: '-3', label: 'Basement 3 (B3)' },
  { value: '-2', label: 'Basement 2 (B2)' },
  { value: '-1', label: 'Basement 1 (B1)' },
  { value: '0', label: 'Ground floor (G)' },
  ...Array.from({ length: 40 }, (_, i) => ({ value: String(i + 1), label: `Floor ${i + 1}` })),
];

/** Discount-duration presets (days); the server caps a discount at 30 days total. */
const DISCOUNT_DURATION_OPTIONS: { days: number; label: string }[] = [
  { days: 1, label: '24 hours' },
  { days: 3, label: '3 days' },
  { days: 7, label: '7 days' },
  { days: 14, label: '14 days' },
];

/** Split a comma-separated facility-name field into a trimmed, blank-free list. */
function splitNames(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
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
        <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
          {icon}
        </View>
        <View className="flex-1">
          <Body className="text-[15px] font-semibold">{title}</Body>
          {subtitle ? (
            <Caption className="mt-0.5 text-ink-secondary">{subtitle}</Caption>
          ) : null}
        </View>
      </View>
      <View className="gap-4">{children}</View>
    </View>
  );
}

/** Compact form-field label rendered above a control. */
function FieldLabel({ label, required }: { label: string; required?: boolean }) {
  return (
    <Caption className="font-medium text-ink-secondary">
      {label}
      {required ? <Caption className="text-brand-primary"> *</Caption> : null}
    </Caption>
  );
}

/** Chip used for chip-based single/multi selectors. */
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
        'rounded-pill border px-3.5 py-2',
        active
          ? 'border-brand-primary bg-brand-primary'
          : 'border-card-border bg-neutral-bg',
      )}
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      <Caption
        className={cn(
          'font-semibold',
          active ? 'text-white' : 'text-ink-secondary',
        )}
      >
        {label}
      </Caption>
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

/** Generic bottom-sheet single-select. */
function PickerSheet<T extends string>({
  visible,
  title,
  options,
  value,
  onSelect,
  onClose,
}: {
  visible: boolean;
  title: string;
  options: { value: T; label: string; subtitle?: string }[];
  value: T | undefined;
  onSelect: (v: T) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 justify-end bg-black/40" onPress={onClose}>
        <Pressable
          className="max-h-[75%] rounded-t-card bg-neutral-bg p-4"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
          onPress={() => {}}
        >
          <View className="items-center pb-2">
            <View className="h-1 w-10 rounded-full bg-card-border" />
          </View>
          <Heading level="h3" className="mb-3 px-1">{title}</Heading>
          <ScrollView showsVerticalScrollIndicator={false}>
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <Pressable
                  key={opt.value}
                  accessibilityRole="button"
                  onPress={() => { onSelect(opt.value); onClose(); }}
                  className="flex-row items-center justify-between rounded-field px-3 py-3.5 active:bg-brand-tint"
                >
                  <View className="flex-1">
                    <Body className={cn('text-[15px]', active ? 'font-semibold text-brand-dark' : 'text-ink')}>
                      {opt.label}
                    </Body>
                    {opt.subtitle ? (
                      <Caption className="text-ink-secondary">{opt.subtitle}</Caption>
                    ) : null}
                  </View>
                  {active ? <Check size={18} color={colors.brand.primary} strokeWidth={2.5} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** SubCity bottom-sheet — shows subcities filtered to the selected city. */
function SubCitySheet({
  visible,
  options,
  value,
  onSelect,
  onClose,
}: {
  visible: boolean;
  options: SubCityOption[];
  value: string | undefined;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 justify-end bg-black/40" onPress={onClose}>
        <Pressable
          className="max-h-[75%] rounded-t-card bg-neutral-bg p-4"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
          onPress={() => {}}
        >
          <View className="items-center pb-2">
            <View className="h-1 w-10 rounded-full bg-card-border" />
          </View>
          <Heading level="h3" className="mb-3 px-1">Select subcity</Heading>
          <ScrollView showsVerticalScrollIndicator={false}>
            {options.map((s) => {
              const active = s.id === value;
              return (
                <Pressable
                  key={s.id}
                  accessibilityRole="button"
                  onPress={() => { onSelect(s.id); onClose(); }}
                  className="flex-row items-center justify-between rounded-field px-3 py-3.5 active:bg-brand-tint"
                >
                  <View className="flex-1">
                    <Body className={cn('text-[15px]', active ? 'font-semibold text-brand-dark' : 'text-ink')}>
                      {s.subcityName}
                    </Body>
                  </View>
                  {active ? <Check size={18} color={colors.brand.primary} strokeWidth={2.5} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export default function NewListingScreen() {
  const redirectingBroker = useBrokerOwnerGuard();
  const colors = useThemeColors();
  const { colorScheme } = useColorScheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isEdit = typeof id === 'string' && id.length > 0;

  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState<ListingPurpose>('rent');
  const [propertyType, setPropertyType] = useState('apartment');
  const [price, setPrice] = useState('');
  const [isNegotiable, setIsNegotiable] = useState(false);
  const [discountEnabled, setDiscountEnabled] = useState(false);
  const [discountPrice, setDiscountPrice] = useState('');
  const [discountDurationDays, setDiscountDurationDays] = useState<number | null>(null);
  // Set only when editing a listing that already has an active/scheduled discount — shown as
  // "Active until <date>" with an "End discount now" action instead of duration chips, since we
  // can't re-derive which preset (if any) produced the stored expiry.
  const [existingDiscountExpiresAt, setExistingDiscountExpiresAt] = useState<string | undefined>();
  const [constructionStatus, setConstructionStatus] = useState<ConstructionStatus>('ready_to_move');
  const [selectedCityId, setSelectedCityId] = useState<string | undefined>();
  const [subCityId, setSubCityId] = useState<string | undefined>();
  const [description, setDescription] = useState('');
  const [bedrooms, setBedrooms] = useState(1);
  const [bathrooms, setBathrooms] = useState(1);
  const [kitchens, setKitchens] = useState(1);
  const [area, setArea] = useState('');
  const [floorCount, setFloorCount] = useState(0);
  const [woreda, setWoreda] = useState('');
  // Comma-separated facility names, e.g. "ABC Academy, DEF School".
  const [nearbySchools, setNearbySchools] = useState('');
  const [nearbyHospitals, setNearbyHospitals] = useState('');
  const [nearbyMarkets, setNearbyMarkets] = useState('');
  const [location, setLocation] = useState<LatLng | null>(null);
  const [mapVisible, setMapVisible] = useState(false);
  const [subCitySheetVisible, setSubCitySheetVisible] = useState(false);
  const [constructionSheetVisible, setConstructionSheetVisible] = useState(false);
  const [floorSheetVisible, setFloorSheetVisible] = useState(false);
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [video, setVideo] = useState<ListingVideo | null>(null);
  const [amenities, setAmenities] = useState<Record<AmenityKey, boolean>>({
    hasParking: false,
    hasGenerator: false,
    hasWaterTank: false,
    hasElevator: false,
    hasSecurityGuard: false,
    hasBalconyTerrace: false,
    isFurnished: false,
  });

  const [allSubCities, setAllSubCities] = useState<SubCityOption[]>([]);
  const [loadingSubCities, setLoadingSubCities] = useState(true);
  // Scoped to the Location section (not the generic submit-error banner at the bottom of the
  // form) so a failed/empty city fetch is explained right next to the control it affects,
  // instead of a message appearing at the bottom of the screen with no obvious connection to it.
  const [locationError, setLocationError] = useState<string | undefined>();
  const [loadingListing, setLoadingListing] = useState(isEdit);
  const [error, setError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState<'draft' | 'review' | 'save' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | undefined>();
  // Reserves room above the keyboard for the sticky footer, so an auto-scrolled focused
  // field doesn't land underneath it — see StickyFormFooter's `onHeightChange` doc.
  const [footerHeight, setFooterHeight] = useState(0);

  // Bumped by the "Retry" button to re-run the effect below without calling a setState setter
  // synchronously from within an effect (see the `retryLoadSubCities` handler).
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const rows = await fetchSubCities();
        if (!active) return;
        setAllSubCities(rows);
        // Default city: first one named "Addis Ababa", otherwise the first in the list.
        if (!isEdit && rows.length > 0) {
          const addis = rows.find((s) => s.cityName.toLowerCase().includes('addis'));
          setSelectedCityId((addis ?? rows[0]).cityId);
        }
        setLocationError(rows.length === 0 ? 'No cities are available right now.' : undefined);
      } catch (err) {
        if (!active) return;
        // Log the real cause for diagnosis — the UI message below is intentionally generic,
        // but "check your connection" should only ever be shown for an actual connectivity
        // failure, not for e.g. a permissions/schema error that reached the server just fine.
        console.error('[owner/new] Failed to load cities/subcities:', err);
        const message = err instanceof Error ? err.message : String(err);
        const isNetworkFailure = /network|fetch|timed? ?out|offline|abort/i.test(message);
        setLocationError(
          isNetworkFailure
            ? 'Could not load locations. Check your connection and try again.'
            : 'Could not load locations right now. Please try again.',
        );
      } finally {
        if (active) setLoadingSubCities(false);
      }
    })();
    return () => { active = false; };
  }, [isEdit, reloadTick]);

  const retryLoadSubCities = () => {
    setLoadingSubCities(true);
    setLocationError(undefined);
    setReloadTick((t) => t + 1);
  };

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
        setIsNegotiable(l.isNegotiable);
        // Only hydrate as an existing discount if it's still active — a lapsed deal_price/
        // deal_expires_at left over on the row (never cleared automatically; see
        // isDiscountActive) should not resurface as "Active until <past date>" on edit.
        if (isDiscountActive(l)) {
          setDiscountEnabled(true);
          setDiscountPrice(String(l.discountPrice));
          setExistingDiscountExpiresAt(l.discountExpiresAt);
        }
        setConstructionStatus(l.constructionStatus);
        setSubCityId(l.subCityId);
        setDescription(l.description ?? '');
        setBedrooms(l.bedrooms);
        setBathrooms(l.bathrooms);
        setKitchens(l.kitchens ?? 1);
        setArea(l.areaSqm != null ? String(l.areaSqm) : '');
        setFloorCount(l.floorCount);
        setWoreda(l.woreda ?? '');
        setNearbySchools((l.nearbySchools ?? []).join(', '));
        setNearbyHospitals((l.nearbyHospitals ?? []).join(', '));
        setNearbyMarkets((l.nearbyMarkets ?? []).join(', '));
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
        const existingVideo = await getListingVideo(id);
        if (active) setVideo(existingVideo);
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
  const isResidential = propertyType !== 'land';

  const discountPriceNum = Number(discountPrice.replace(/[^0-9.]/g, ''));
  // A discount is only actually submitted once the owner picks a duration (new discount) or the
  // listing already has one running (edit mode, shown as "Active until …" instead of chips).
  // The actual expiry timestamp is computed at submit time (computeDiscountExpiresAt, called
  // from an event handler) — Date.now() must never be read during render.
  const hasDiscountExpiry = discountDurationDays != null || existingDiscountExpiresAt != null;
  const discountPriceInvalid = discountEnabled && discountPrice.trim().length > 0 && !(discountPriceNum > 0 && discountPriceNum < priceNum);
  const discountMissingInput = discountEnabled && !(discountPriceNum > 0 && discountPriceNum < priceNum && hasDiscountExpiry);
  const discountError = discountPriceInvalid
    ? 'Discount price must be a positive number below the asking price.'
    : discountEnabled && discountPriceNum > 0 && !hasDiscountExpiry
      ? 'Choose how long the discount should run.'
      : undefined;

  /** Computed only from an event handler (save/saveEdit) — never during render. */
  const computeDiscountExpiresAt = (): string | undefined =>
    discountDurationDays != null
      ? new Date(Date.now() + discountDurationDays * 24 * 60 * 60 * 1000).toISOString()
      : existingDiscountExpiresAt;

  const valid =
    title.trim().length >= 10 &&
    priceNum > 0 &&
    !!propertyType &&
    !!purpose &&
    !!subCityId &&
    !discountMissingInput;

  const toggleAmenity = (key: AmenityKey) =>
    setAmenities((prev) => ({ ...prev, [key]: !prev[key] }));

  // Unique cities derived from subcity list, preserving alphabetical order.
  const cities = useMemo<CityOption[]>(() => {
    const seen = new Set<string>();
    const result: CityOption[] = [];
    for (const s of allSubCities) {
      if (!seen.has(s.cityId)) {
        seen.add(s.cityId);
        result.push({ id: s.cityId, name: s.cityName });
      }
    }
    return result;
  }, [allSubCities]);

  // When allSubCities loads in edit mode, derive the city from the saved subcity.
  // Set directly during render (React's documented pattern for adjusting state from
  // data changes) instead of in a useEffect, which would cause an extra cascading
  // render on top of the one React already gives us here.
  if (isEdit && subCityId && !selectedCityId) {
    const match = allSubCities.find((s) => s.id === subCityId);
    if (match) setSelectedCityId(match.cityId);
  }

  const filteredSubCities = useMemo(
    () => allSubCities.filter((s) => s.cityId === selectedCityId),
    [allSubCities, selectedCityId],
  );

  const handleCityChange = (cityId: string) => {
    setSelectedCityId(cityId);
    // Clear subcity if it no longer belongs to the new city.
    const stillValid = allSubCities.some((s) => s.cityId === cityId && s.id === subCityId);
    if (!stillValid) setSubCityId(undefined);
  };

  const subCityLabel = useMemo(
    () => allSubCities.find((s) => s.id === subCityId),
    [allSubCities, subCityId],
  );

  const constructionLabel = useMemo(
    () => CONSTRUCTION_STATUS_OPTIONS.find((o) => o.value === constructionStatus)?.label ?? '',
    [constructionStatus],
  );

  const floorLabel = useMemo(
    () => FLOOR_OPTIONS.find((o) => o.value === String(floorCount))?.label ?? formatFloor(floorCount),
    [floorCount],
  );

  const save = async (mode: 'draft' | 'review') => {
    if (!valid || !subCityId) {
      setError('Fill in all required fields.');
      return;
    }
    setError(undefined);
    setSubmitting(mode);
    setStatusMsg('Saving listing…');
    try {
      await becomeOwner();
      const newId = await createListing({
        title,
        description,
        price: priceNum,
        propertyType,
        purpose,
        subCityId,
        isNegotiable,
        constructionStatus,
        bedrooms,
        bathrooms,
        kitchens,
        areaSqm: area ? Number(area.replace(/[^0-9.]/g, '')) : undefined,
        floorCount,
        woreda,
        nearbySchools: splitNames(nearbySchools),
        nearbyHospitals: splitNames(nearbyHospitals),
        nearbyMarkets: splitNames(nearbyMarkets),
        lat: location?.lat,
        lng: location?.lng,
        discountPrice: discountEnabled ? discountPriceNum : undefined,
        discountExpiresAt: discountEnabled ? computeDiscountExpiresAt() : undefined,
        ...amenities,
      });

      let uploadFailures = 0;
      let firstUploadError: string | undefined;
      for (let i = 0; i < photos.length; i++) {
        setStatusMsg(`Uploading photo ${i + 1} of ${photos.length}…`);
        try {
          await uploadListingPhoto(newId, photos[i], i === 0, i);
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
        await submitListingForReview(newId);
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
        isNegotiable,
        constructionStatus,
        bedrooms,
        bathrooms,
        kitchens,
        areaSqm: area ? Number(area.replace(/[^0-9.]/g, '')) : undefined,
        floorCount,
        woreda,
        nearbySchools: splitNames(nearbySchools),
        nearbyHospitals: splitNames(nearbyHospitals),
        nearbyMarkets: splitNames(nearbyMarkets),
        lat: location?.lat,
        lng: location?.lng,
        discountPrice: discountEnabled ? discountPriceNum : undefined,
        discountExpiresAt: discountEnabled ? computeDiscountExpiresAt() : undefined,
        ...amenities,
      });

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

  const endDiscountNow = async () => {
    if (!isEdit) return;
    try {
      await clearDiscount(id);
      setDiscountEnabled(false);
      setDiscountPrice('');
      setDiscountDurationDays(null);
      setExistingDiscountExpiresAt(undefined);
    } catch (err) {
      setError(friendlyListingError(err));
    }
  };

  const busy = submitting !== null;

  // Broker sessions are redirected away by the guard above; render nothing meanwhile.
  if (redirectingBroker) return null;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      {/* Header */}
      <View className="flex-row items-center gap-3 border-b border-card-border bg-card-bg px-4 py-3">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <View className="flex-1">
          <Caption className="text-brand-primary uppercase tracking-widest font-bold text-[10px]">
            {isEdit ? 'Edit' : 'New Listing'}
          </Caption>
          <Heading level="h3">{isEdit ? 'Edit Listing' : 'List Your Property'}</Heading>
        </View>
      </View>

      {isEdit && loadingListing ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <>
          <FormScrollView
            style={{ flex: 1 }}
            // `bottomOffset` is what actually keeps a scrolled-to field clear of the sticky
            // footer (it's the target gap above the keyboard); `extraKeyboardSpace` has to
            // match so the ScrollView has enough scrollable room to reach that position.
            bottomOffset={footerHeight + 16}
            extraKeyboardSpace={footerHeight + 16}
            contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 24 }}
          >
            {/* Photos */}
            <Section
              icon={<Sparkles size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Photos"
              subtitle="High-quality images help your listing stand out. The first photo becomes the cover."
            >
              {isEdit ? (
                <View className="gap-3">
                  <ListingMediaManager listingId={id} />
                  <View className="flex-row items-start gap-2 rounded-field bg-brand-tint px-3 py-2.5">
                    <Info size={14} color={colors.brand.primary} strokeWidth={2} />
                    <Caption className="flex-1 text-brand-dark">
                      Add more photos below — they will be appended when you save.
                    </Caption>
                  </View>
                  <PhotoPicker photos={photos} onChange={setPhotos} />
                </View>
              ) : (
                <PhotoPicker photos={photos} onChange={setPhotos} />
              )}

              {/* Optional walkthrough video — uploads immediately to its own
                  listing_media row, so it needs a saved listing (edit mode). */}
              <VideoSlot listingId={isEdit ? id : null} value={video} onChange={setVideo} />
            </Section>

            {/* Basic Information */}
            <Section
              icon={<Building2 size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Basic Information"
              subtitle="The essentials that tenants and buyers see first."
            >
              <View className="gap-2">
                <FieldLabel label="Purpose" required />
                <View className="flex-row gap-2">
                  <Chip label="For rent" active={purpose === 'rent'} onPress={() => setPurpose('rent')} />
                  <Chip label="For sale" active={purpose === 'sale'} onPress={() => setPurpose('sale')} />
                </View>
              </View>

              <View className="gap-2">
                <FieldLabel label="Property type" required />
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
              </View>

              <InputField
                label="Listing title"
                value={title}
                onChangeText={setTitle}
                autoCapitalize="sentences"
              />

              {/* Price + Negotiable */}
              <View className="gap-2">
                <InputField
                  label={purpose === 'rent' ? 'Monthly price (ETB)' : 'Sale price (ETB)'}
                  value={price}
                  onChangeText={setPrice}
                  keyboardType="number-pad"
                  leftIcon={<DollarSign size={16} color={colors.ink.muted} strokeWidth={2} />}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setIsNegotiable((v) => !v)}
                  className="flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3"
                >
                  <View className="flex-1">
                    <Body className="text-[14px] font-medium">Price is negotiable</Body>
                    <Caption className="text-ink-secondary">Buyers can make an offer below asking price</Caption>
                  </View>
                  <Switch
                    value={isNegotiable}
                    onValueChange={setIsNegotiable}
                    trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                    thumbColor={colors.white}
                  />
                </Pressable>
              </View>

              {/* Limited-time price drop ("Discount") */}
              <View className="gap-2">
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setDiscountEnabled((v) => !v)}
                  className="flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3"
                >
                  <View className="flex-1">
                    <Body className="text-[14px] font-medium">Limited-time price drop</Body>
                    <Caption className="text-ink-secondary">Show a discounted price that expires automatically</Caption>
                  </View>
                  <Switch
                    value={discountEnabled}
                    onValueChange={setDiscountEnabled}
                    trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                    thumbColor={colors.white}
                  />
                </Pressable>

                {discountEnabled ? (
                  <View className="gap-2 rounded-field border border-card-border bg-neutral-bg p-3">
                    <InputField
                      label="Discount price (ETB)"
                      value={discountPrice}
                      onChangeText={setDiscountPrice}
                      keyboardType="number-pad"
                      leftIcon={<Percent size={16} color={colors.ink.muted} strokeWidth={2} />}
                    />
                    {existingDiscountExpiresAt && discountDurationDays == null ? (
                      <View className="flex-row items-center justify-between">
                        <Caption className="text-ink-secondary">
                          Active until {new Date(existingDiscountExpiresAt).toLocaleString()}
                        </Caption>
                        <Pressable accessibilityRole="button" onPress={() => void endDiscountNow()}>
                          <Caption className="font-semibold text-danger">End discount now</Caption>
                        </Pressable>
                      </View>
                    ) : (
                      <>
                        <FieldLabel label="Runs for" required />
                        <View className="flex-row flex-wrap gap-2">
                          {DISCOUNT_DURATION_OPTIONS.map((opt) => (
                            <Chip
                              key={opt.days}
                              label={opt.label}
                              active={discountDurationDays === opt.days}
                              onPress={() => setDiscountDurationDays(opt.days)}
                            />
                          ))}
                        </View>
                      </>
                    )}
                    {discountError ? <Caption className="text-danger">{discountError}</Caption> : null}
                  </View>
                ) : null}
              </View>

              {/* Construction status */}
              <View className="gap-2">
                <FieldLabel label="Construction status" required />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConstructionSheetVisible(true)}
                  className="flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3.5"
                  style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
                >
                  <View className="flex-row items-center gap-3">
                    <HardHat size={16} color={colors.ink.muted} strokeWidth={2} />
                    <Body className="text-[15px]">{constructionLabel}</Body>
                  </View>
                  <ChevronDown size={18} color={colors.ink.muted} strokeWidth={2} />
                </Pressable>
              </View>
            </Section>

            {/* Location */}
            <Section
              icon={<MapPin size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Location"
              subtitle="Help buyers find your property."
            >
              {loadingSubCities ? (
                <View className="flex-row items-center gap-2 py-2">
                  <ActivityIndicator color={colors.brand.primary} />
                  <Caption>Loading locations…</Caption>
                </View>
              ) : cities.length === 0 ? (
                // Never leave the City field silently empty — an error or an empty result
                // both get an explicit, visible state with a way to recover.
                <View className="gap-2">
                  <FieldLabel label="City" required />
                  <View className="gap-2 rounded-field border border-dashed border-card-border bg-neutral-bg px-4 py-3.5">
                    <Caption className="text-ink-secondary">
                      {locationError ?? 'No cities are available right now.'}
                    </Caption>
                    <Pressable
                      accessibilityRole="button"
                      onPress={retryLoadSubCities}
                      className="self-start rounded-field border border-card-border bg-card-bg px-3 py-2"
                      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
                    >
                      <Caption className="font-semibold text-brand-primary">Retry</Caption>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <>
                  {/* City selector */}
                  <View className="gap-2">
                    <FieldLabel label="City" required />
                    <View className="flex-row flex-wrap gap-2">
                      {cities.map((c) => (
                        <Chip
                          key={c.id}
                          label={c.name}
                          active={selectedCityId === c.id}
                          onPress={() => handleCityChange(c.id)}
                        />
                      ))}
                    </View>
                  </View>

                  {/* Subcity selector — filtered to selected city */}
                  <View className="gap-2">
                    <FieldLabel label="Subcity" required />
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => filteredSubCities.length > 0 && setSubCitySheetVisible(true)}
                      className="flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3.5"
                      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
                    >
                      {subCityLabel ? (
                        <View className="flex-1">
                          <Body className="text-[15px] font-medium">{subCityLabel.subcityName}</Body>
                        </View>
                      ) : (
                        <Body className="text-[15px] text-ink-muted">
                          {selectedCityId ? 'Select a subcity' : 'Select a city first'}
                        </Body>
                      )}
                      <ChevronDown size={18} color={colors.ink.muted} strokeWidth={2} />
                    </Pressable>
                  </View>
                </>
              )}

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
                    <Body className="text-[14px] font-medium">
                      {location ? 'Location pinned' : 'Pin on map'}
                    </Body>
                    <Caption className="mt-0.5 text-ink-secondary">
                      {location
                        ? `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`
                        : 'Tap to set the exact spot for the map & search'}
                    </Caption>
                  </View>
                  {location ? (
                    <Check size={18} color={colors.brand.primary} strokeWidth={2.4} />
                  ) : null}
                </Pressable>
              </View>

              <InputField
                label="Woreda (optional)"
                value={woreda}
                onChangeText={setWoreda}
                autoCapitalize="words"
              />
            </Section>

            {/* Property Features */}
            <Section
              icon={<Layers size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Property Features"
              subtitle="Rooms, size, and floor details."
            >
              {isResidential ? (
                <View className="flex-row gap-3">
                  <Stepper
                    icon={<Bed size={14} color={colors.ink.secondary} strokeWidth={2} />}
                    label="Bedrooms"
                    value={bedrooms}
                    onChange={setBedrooms}
                  />
                  <Stepper
                    icon={<Bath size={14} color={colors.ink.secondary} strokeWidth={2} />}
                    label="Bathrooms"
                    value={bathrooms}
                    onChange={setBathrooms}
                  />
                  <Stepper
                    icon={<CookingPot size={14} color={colors.ink.secondary} strokeWidth={2} />}
                    label="Kitchens"
                    value={kitchens}
                    onChange={setKitchens}
                  />
                </View>
              ) : null}

              {/* Floor the unit sits on — a labelled picker (B3…G…40), not a count. */}
              <View className="gap-2">
                <FieldLabel label="Floor" />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setFloorSheetVisible(true)}
                  className="flex-row items-center justify-between rounded-field border border-card-border bg-neutral-bg px-4 py-3.5"
                  style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
                >
                  <View className="flex-row items-center gap-3">
                    <Layers size={16} color={colors.ink.muted} strokeWidth={2} />
                    <Body className="text-[15px]">{floorLabel}</Body>
                  </View>
                  <ChevronDown size={18} color={colors.ink.muted} strokeWidth={2} />
                </Pressable>
              </View>

              <InputField
                label="Area (sqm)"
                value={area}
                onChangeText={setArea}
                keyboardType="number-pad"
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
                    key={a.key}
                    label={a.label}
                    active={amenities[a.key]}
                    onPress={() => toggleAmenity(a.key)}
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
                <InputField
                  label="Nearby schools"
                  value={nearbySchools}
                  onChangeText={setNearbySchools}
                  autoCapitalize="words"
                  leftIcon={<GraduationCap size={18} color={colors.ink.muted} strokeWidth={2} />}
                />
                <InputField
                  label="Nearby hospitals"
                  value={nearbyHospitals}
                  onChangeText={setNearbyHospitals}
                  autoCapitalize="words"
                  leftIcon={<Hospital size={18} color={colors.ink.muted} strokeWidth={2} />}
                />
                <InputField
                  label="Nearby markets"
                  value={nearbyMarkets}
                  onChangeText={setNearbyMarkets}
                  autoCapitalize="words"
                  leftIcon={<Store size={18} color={colors.ink.muted} strokeWidth={2} />}
                />
              </View>
            </Section>

            {/* Description */}
            <Section
              icon={<Info size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Description"
              subtitle="Highlight what makes this property special."
            >
              <InputField
                label="Description"
                value={description}
                onChangeText={setDescription}
                multiline
                autoCapitalize="sentences"
              />
            </Section>

            {error ? (
              <View className="rounded-field border border-danger bg-danger-bg px-4 py-3">
                <Caption className="text-danger">{error}</Caption>
              </View>
            ) : null}
            {statusMsg ? (
              <View className="flex-row items-center justify-center gap-2">
                <ActivityIndicator color={colors.brand.primary} />
                <Caption>{statusMsg}</Caption>
              </View>
            ) : null}
          </FormScrollView>

          <StickyFormFooter
            className="border-t border-card-border bg-card-bg px-4 pt-4"
            onHeightChange={setFooterHeight}
          >
            {isEdit ? (
              <Button
                label="Save changes"
                size="lg"
                leftIcon={<Check size={18} color={colors.white} strokeWidth={2.4} />}
                loading={submitting === 'save'}
                disabled={!valid || busy}
                onPress={saveEdit}
              />
            ) : (
              <View className="gap-3">
                <Button
                  label="Submit for review"
                  size="lg"
                  leftIcon={<Send size={18} color={colors.white} strokeWidth={2.4} />}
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
              </View>
            )}
          </StickyFormFooter>
        </>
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

      <SubCitySheet
        visible={subCitySheetVisible}
        options={filteredSubCities}
        value={subCityId}
        onSelect={setSubCityId}
        onClose={() => setSubCitySheetVisible(false)}
      />

      <PickerSheet
        visible={constructionSheetVisible}
        title="Construction status"
        options={CONSTRUCTION_STATUS_OPTIONS}
        value={constructionStatus}
        onSelect={setConstructionStatus}
        onClose={() => setConstructionSheetVisible(false)}
      />

      <PickerSheet
        visible={floorSheetVisible}
        title="Select floor"
        options={FLOOR_OPTIONS}
        value={String(floorCount)}
        onSelect={(v) => setFloorCount(Number(v))}
        onClose={() => setFloorSheetVisible(false)}
      />
    </SafeAreaView>
  );
}
