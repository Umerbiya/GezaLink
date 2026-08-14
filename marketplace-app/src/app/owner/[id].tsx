import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowUpDown,
  Bath,
  BedDouble,
  Building2,
  Calendar,
  Car,
  Check,
  DoorOpen,
  Droplet,
  HardHat,
  Home,
  Layers,
  MapPin,
  Maximize,
  Pencil,
  Percent,
  RefreshCw,
  Rocket,
  Send,
  Sofa,
  Sparkles,
  Tag,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ListingGallery } from '@/components/listing-gallery';
import { RenewalBanner } from '@/components/renewal-banner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible } from '@/components/ui/collapsible';
import { DiscountCountdown } from '@/components/ui/discount-countdown';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useBrokerOwnerGuard } from '@/hooks/use-broker-owner-guard';
import { useOwnerListingActions } from '@/hooks/use-owner-listing-actions';
import { cn } from '@/lib/cn';
import { formatDateLong } from '@/lib/date';
import { formatPriceCompact } from '@/lib/format';
import { getRenewalState } from '@/lib/renewal';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { discountPercent, isDiscountActive } from '@/services/listings';
import { ErrorView } from '@/components/errors/error-view';
import { classifyError, type AppErrorKind } from '@/lib/errors';
import { captureError } from '@/lib/telemetry';
import { useNetwork } from '@/providers/network-provider';
import { fetchSubCities } from '@/services/supabase/geography-repo';
import {
  fetchListingForEdit,
  fetchMyListings,
  listListingMedia,
} from '@/services/supabase/owner-listings-repo';
import { getListingVideo, videoUrl } from '@/services/supabase/video-upload';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import {
  CONSTRUCTION_STATUS_OPTIONS,
  PROPERTY_TYPE_OPTIONS,
  type EditableListing,
  type ListingStatus,
  type MyListing,
} from '@/types/listing-management';

const STATUS_STYLE: Record<ListingStatus, { labelKey: MessageKey; className: string }> = {
  draft: { labelKey: 'owner.status.draft', className: 'bg-card-border text-ink-secondary' },
  pending_verification: { labelKey: 'owner.status.pendingVerification', className: 'bg-gold-bg text-gold' },
  active: { labelKey: 'owner.status.active', className: 'bg-brand-primary text-white' },
  reserved: { labelKey: 'owner.status.reserved', className: 'bg-gold-bg text-gold' },
  rented: { labelKey: 'owner.status.rented', className: 'bg-card-border text-ink-secondary' },
  sold: { labelKey: 'owner.status.sold', className: 'bg-card-border text-ink-secondary' },
  expired: { labelKey: 'owner.status.expired', className: 'bg-card-border text-ink-secondary' },
  closed: { labelKey: 'owner.status.closed', className: 'bg-card-border text-ink-secondary' },
};

const AMENITY_META: { key: keyof EditableListing; label: string; icon: IconComponent }[] = [
  { key: 'hasParking', label: 'Parking', icon: Car },
  { key: 'hasGenerator', label: 'Generator', icon: Zap },
  { key: 'hasWaterTank', label: 'Water Tank', icon: Droplet },
  { key: 'hasElevator', label: 'Elevator', icon: ArrowUpDown },
  { key: 'hasSecurityGuard', label: 'Security', icon: Check },
  { key: 'hasBalconyTerrace', label: 'Balcony', icon: DoorOpen },
  { key: 'isFurnished', label: 'Furnished', icon: Sofa },
];

function StatusBadge({ status }: { status: ListingStatus }) {
  const { t } = useTranslation();
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.draft;
  return (
    <View className={cn('self-start rounded-pill px-2.5 py-1', s.className.split(' ')[0])}>
      <Caption className={cn('font-semibold', s.className.split(' ').slice(1).join(' '))}>{t(s.labelKey)}</Caption>
    </View>
  );
}

function Stat({ icon: Icon, value, label }: { icon: IconComponent; value: string; label: string }) {
  const colors = useThemeColors();
  return (
    <View className="flex-1 items-center gap-1.5 rounded-field border border-card-border bg-card-bg py-4">
      <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
        <Icon size={18} color={colors.brand.primary} strokeWidth={2} />
      </View>
      <Body className="text-[16px] font-bold">{value}</Body>
      <Caption className="text-[11px] font-medium uppercase tracking-wider">{label}</Caption>
    </View>
  );
}

function DetailRow({ icon: Icon, label, value }: { icon: IconComponent; label: string; value: string }) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-3 py-3">
      <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
        <Icon size={16} color={colors.brand.primary} strokeWidth={2} />
      </View>
      <View className="flex-1">
        <Caption>{label}</Caption>
        <Body className="text-[14px] font-semibold">{value}</Body>
      </View>
    </View>
  );
}

/** Single-line timeline entry (icon + sentence) for the Activity card — unlike
 * `DetailRow`, there's no separate label/value pair, just one fact per row. */
function ActivityRow({ icon: Icon, text }: { icon: IconComponent; text: string }) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-3 py-3">
      <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
        <Icon size={16} color={colors.brand.primary} strokeWidth={2} />
      </View>
      <Body className="flex-1 text-[14px] font-medium">{text}</Body>
    </View>
  );
}

function AmenityChip({ icon: Icon, label }: { icon: IconComponent; label: string }) {
  const colors = useThemeColors();
  return (
    <View className="grow basis-[47%] flex-row items-center gap-2.5 rounded-field border border-card-border bg-card-bg p-3">
      <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
        <Icon size={17} color={colors.brand.primary} strokeWidth={2} />
      </View>
      <Body className="flex-1 font-medium">{label}</Body>
    </View>
  );
}

export default function OwnerListingDetailScreen() {
  const redirectingBroker = useBrokerOwnerGuard();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { isOnline } = useNetwork();

  const [editable, setEditable] = useState<EditableListing | null>(null);
  const [summary, setSummary] = useState<MyListing | undefined>(undefined);
  const [images, setImages] = useState<string[]>([]);
  const [video, setVideo] = useState<string | undefined>(undefined);
  const [cityName, setCityName] = useState<string | undefined>(undefined);
  const [subcityName, setSubcityName] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [errorKind, setErrorKind] = useState<AppErrorKind | null>(null);

  const load = useCallback(async () => {
    if (typeof id !== 'string') return;
    let editableRes: EditableListing | null;
    try {
      const [res, mine, media, videoRow] = await Promise.all([
        fetchListingForEdit(id),
        fetchMyListings(),
        listListingMedia(id),
        getListingVideo(id),
      ]);
      editableRes = res;
      setEditable(editableRes);
      const found = mine.find((m) => m.id === id);
      setSummary(found);
      const photoUrls = media.map((m) => m.url);
      setImages(photoUrls.length > 0 ? photoUrls : found?.coverUrl ? [found.coverUrl] : []);
      setVideo(videoRow && videoRow.status === 'ready' ? (videoUrl(videoRow.storage_url) ?? undefined) : undefined);
      setErrorKind(null);
    } catch (err) {
      const kind = classifyError(err, isOnline);
      setErrorKind(kind);
      captureError(err, { screen: 'owner-listing-detail', kind });
      setLoading(false);
      return;
    }

    // City/subcity name is cosmetic (location line only) — never let it fail
    // the whole screen the way a bundled Promise.all would.
    try {
      const subcities = await fetchSubCities();
      const subcity = editableRes ? subcities.find((s) => s.id === editableRes.subCityId) : undefined;
      setCityName(subcity?.cityName);
      setSubcityName(subcity?.subcityName);
    } catch (err) {
      console.error('[owner/[id]] Failed to load city/subcity name:', err);
    } finally {
      setLoading(false);
    }
    // Deliberately excludes `isOnline` — it only affects how a caught error is
    // classified, and refreshing `load`'s identity on every connectivity flap
    // would re-run the focus effect below more than intended.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Refetch on every focus (not just mount) so edits made in /owner/new or a boost
  // request submitted in /owner/boost are reflected immediately on return.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const { confirmSubmit, confirmRenew, confirmDelete, confirmEndDiscount } = useOwnerListingActions({
    onSubmitted: () => void load(),
    onRenewed: () => void load(),
    onDeleted: () => router.back(),
    onDiscountEnded: () => void load(),
  });

  // Broker sessions are redirected away by the guard above; render nothing meanwhile.
  if (redirectingBroker) return null;

  if (loading) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 items-center justify-center bg-neutral-bg">
        <ActivityIndicator color={colors.brand.primary} />
      </SafeAreaView>
    );
  }

  if (!editable) {
    return <ErrorView kind={errorKind ?? 'not-found'} variant="full" onRetry={() => void load()} />;
  }

  const canEdit = ['draft', 'pending_verification', 'active'].includes(editable.status);
  const renewal = summary ? getRenewalState(summary) : { level: 'ok' as const, needsRenewal: false, titleKey: null, messageKey: null };
  const isResidential = editable.propertyType !== 'land';
  const propertyTypeLabel = PROPERTY_TYPE_OPTIONS.find((o) => o.value === editable.propertyType)?.label ?? editable.propertyType;
  const constructionLabel = CONSTRUCTION_STATUS_OPTIONS.find((o) => o.value === editable.constructionStatus)?.label ?? '';
  const activeAmenities = AMENITY_META.filter((a) => editable[a.key] === true);
  const notPublicYet = editable.status === 'draft' || editable.status === 'pending_verification';
  const listingRef = { id: editable.id, title: editable.title };

  return (
    <View className="flex-1 bg-neutral-bg">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 32 }}
      >
        {images.length > 0 ? (
          <ListingGallery images={images} video={video} height={300} />
        ) : (
          <View className="h-[220px] items-center justify-center bg-brand-tint">
            <Home size={40} color={colors.brand.primary} strokeWidth={1.6} />
          </View>
        )}

        <View className="gap-5 p-5">
          {/* Badges + price */}
          <View className="gap-3">
            <View className="flex-row flex-wrap items-center gap-2">
              <StatusBadge status={editable.status} />
              {isDiscountActive(editable) && discountPercent(editable) != null ? (
                <Badge
                  tone="danger"
                  label={`-${discountPercent(editable)}%`}
                  icon={<Percent size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
              {summary?.isBoosted ? (
                <Badge
                  tone="gold"
                  label={t('owner.featured')}
                  icon={<Sparkles size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
              {editable.isNegotiable ? (
                <Badge
                  tone="brand"
                  label={t('owner.detail.negotiable')}
                  icon={<Tag size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
            </View>

            {isDiscountActive(editable) ? (
              <View className="flex-row flex-wrap items-baseline gap-2">
                <Body className="font-medium text-ink-muted line-through">
                  {formatPriceCompact(editable.price, editable.purpose === 'sale' ? 'sale' : 'month')}
                </Body>
                <Body className="text-[22px] font-bold tracking-tight text-danger">
                  {formatPriceCompact(editable.discountPrice as number, editable.purpose === 'sale' ? 'sale' : 'month')}
                </Body>
                <DiscountCountdown expiresAt={editable.discountExpiresAt as string} />
              </View>
            ) : (
              <Body className="text-[22px] font-bold tracking-tight text-ink">
                {formatPriceCompact(editable.price, editable.purpose === 'sale' ? 'sale' : 'month')}
              </Body>
            )}

            <Heading level="h3">{editable.title}</Heading>

            {subcityName ? (
              <View className="flex-row items-center gap-1.5">
                <MapPin size={14} color={colors.ink.muted} strokeWidth={2} />
                <Caption className="text-[12px] font-medium tracking-wide">
                  {subcityName}
                  {cityName ? `, ${cityName}` : ''}
                </Caption>
              </View>
            ) : null}
          </View>

          {notPublicYet ? (
            <View className="rounded-field bg-brand-light px-3 py-2.5">
              <Caption className="text-ink-secondary">{t('owner.detail.notPublicNotice')}</Caption>
            </View>
          ) : null}

          {summary?.isDemoted ? (
            <View className="rounded-field bg-brand-light px-3 py-2.5">
              <Caption className="text-ink-secondary">{t('listing.demotedNotice')}</Caption>
            </View>
          ) : null}

          {renewal.needsRenewal ? <RenewalBanner state={renewal} className="rounded-field" /> : null}

          {/* Stats */}
          <View className="flex-row gap-3">
            {isResidential && editable.bedrooms > 0 ? (
              <Stat icon={BedDouble} value={`${editable.bedrooms}`} label={t('listing.beds')} />
            ) : null}
            {isResidential && editable.bathrooms > 0 ? (
              <Stat icon={Bath} value={`${editable.bathrooms}`} label={t('listing.baths')} />
            ) : null}
            {editable.areaSqm ? (
              <Stat icon={Maximize} value={`${editable.areaSqm}`} label={t('listing.areaUnit')} />
            ) : null}
            {editable.floorCount > 0 ? (
              <Stat icon={Layers} value={`${editable.floorCount}`} label={t('owner.detail.floors')} />
            ) : null}
          </View>

          {/* Property details */}
          <View className="rounded-card border border-card-border bg-card-bg px-4">
            <DetailRow icon={Building2} label={t('owner.detail.propertyType')} value={propertyTypeLabel} />
            <View className="h-px bg-card-border" />
            <DetailRow
              icon={Tag}
              label={t('owner.detail.purpose')}
              value={editable.purpose === 'sale' ? t('owner.detail.forSale') : t('owner.detail.forRent')}
            />
            <View className="h-px bg-card-border" />
            <DetailRow icon={HardHat} label={t('owner.detail.construction')} value={constructionLabel} />
            {editable.woreda ? (
              <>
                <View className="h-px bg-card-border" />
                <DetailRow icon={MapPin} label={t('owner.detail.woreda')} value={editable.woreda} />
              </>
            ) : null}
          </View>

          {/* Description */}
          {editable.description ? (
            <Collapsible title={t('listing.aboutProperty')}>
              <Body muted className="leading-[22px]">
                {editable.description}
              </Body>
            </Collapsible>
          ) : null}

          {/* Amenities */}
          {activeAmenities.length > 0 ? (
            <Collapsible title={t('listing.amenities')}>
              <View className="flex-row flex-wrap gap-3">
                {activeAmenities.map((a) => (
                  <AmenityChip key={a.key} icon={a.icon} label={a.label} />
                ))}
              </View>
            </Collapsible>
          ) : null}

          {/* Activity */}
          {summary ? (
            <View className="gap-3">
              <Heading level="h3">{t('owner.detail.activity')}</Heading>
              <View className="rounded-card border border-card-border bg-card-bg px-4">
                <ActivityRow
                  icon={Calendar}
                  text={t('owner.detail.listedOn', { date: formatDateLong(Date.parse(summary.createdAt)) })}
                />
                {summary.activatedAt ? (
                  <>
                    <View className="h-px bg-card-border" />
                    <ActivityRow
                      icon={Calendar}
                      text={t('owner.detail.liveSince', { date: formatDateLong(Date.parse(summary.activatedAt)) })}
                    />
                  </>
                ) : null}
                {summary.lastRenewedAt ? (
                  <>
                    <View className="h-px bg-card-border" />
                    <ActivityRow
                      icon={RefreshCw}
                      text={t('owner.detail.lastRenewed', { date: formatDateLong(Date.parse(summary.lastRenewedAt)) })}
                    />
                  </>
                ) : null}
              </View>
            </View>
          ) : null}

          {/* Manage listing */}
          <View className="gap-3">
            {canEdit ? (
              <Button
                label={t('owner.action.edit')}
                variant="secondary"
                fullWidth
                leftIcon={<Pencil size={18} color={colors.brand.dark} strokeWidth={2.2} />}
                onPress={() => router.push({ pathname: '/owner/new', params: { id: editable.id } })}
              />
            ) : null}
            {editable.status === 'draft' ? (
              <Button
                label={t('owner.action.submit')}
                fullWidth
                leftIcon={<Send size={18} color={colors.white} strokeWidth={2.2} />}
                onPress={() => confirmSubmit(listingRef)}
              />
            ) : null}
            {renewal.needsRenewal ? (
              <Button
                label={t('owner.action.renew')}
                variant="secondary"
                fullWidth
                leftIcon={<RefreshCw size={18} color={colors.brand.dark} strokeWidth={2.2} />}
                onPress={() => confirmRenew(listingRef)}
              />
            ) : null}
            {editable.status === 'active' && !summary?.isBoosted ? (
              <Button
                label={t('owner.action.boost')}
                variant="secondary"
                fullWidth
                leftIcon={<Rocket size={18} color={colors.brand.dark} strokeWidth={2.2} />}
                onPress={() =>
                  router.push({ pathname: '/owner/boost', params: { listingId: editable.id, title: editable.title } })
                }
              />
            ) : null}
            {isDiscountActive(editable) ? (
              <Button
                label={t('owner.action.endDiscount')}
                variant="danger"
                fullWidth
                leftIcon={<XCircle size={18} color={colors.danger} strokeWidth={2.2} />}
                onPress={() => confirmEndDiscount(listingRef)}
              />
            ) : null}
            <Button
              label={t('owner.action.delete')}
              variant="danger"
              fullWidth
              leftIcon={<Trash2 size={18} color={colors.danger} strokeWidth={2.2} />}
              onPress={() => confirmDelete(listingRef)}
            />
          </View>
        </View>
      </ScrollView>

      {/* Pinned header controls — stay fixed above the gallery. */}
      <View
        style={{ paddingTop: insets.top + 8 }}
        className="absolute left-0 right-0 top-0 flex-row items-center justify-between px-4"
      >
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          className="bg-card-bg/90"
          icon={<ArrowLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        {canEdit ? (
          <IconButton
            accessibilityLabel={t('owner.detail.editA11y')}
            onPress={() => router.push({ pathname: '/owner/new', params: { id: editable.id } })}
            className="bg-card-bg/90"
            icon={<Pencil size={19} color={colors.ink.DEFAULT} strokeWidth={2} />}
          />
        ) : null}
      </View>
    </View>
  );
}
