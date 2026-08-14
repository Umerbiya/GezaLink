import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  ChevronRight,
  Home,
  Inbox,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  Rocket,
  Send,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { RenewalBanner } from '@/components/renewal-banner';
import { AnimatedItem } from '@/components/ui/animated-item';
import { Button } from '@/components/ui/button';
import { FilterTabBar } from '@/components/ui/filter-tab-bar';
import { IconButton } from '@/components/ui/icon-button';
import { ListScreenHeader } from '@/components/ui/list-screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatPrice } from '@/lib/format';
import { getRenewalState, type RenewalState } from '@/lib/renewal';
import { useBrokerOwnerGuard } from '@/hooks/use-broker-owner-guard';
import { useOwnerListingActions } from '@/hooks/use-owner-listing-actions';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { discountPercent, isDiscountActive } from '@/services/listings';
import { fetchMyListings, friendlyListingError } from '@/services/supabase/owner-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import type { ListingStatus, MyListing } from '@/types/listing-management';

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

// Status filter tabs (the "nav bar"). `pending` groups listings awaiting admin
// approval — both freshly submitted and edited-live listings land here.
type FilterKey = 'all' | 'active' | 'pending' | 'draft' | 'archived';

const ARCHIVED_STATUSES: ListingStatus[] = ['rented', 'sold', 'expired', 'closed'];

const FILTERS: { key: FilterKey; labelKey: MessageKey; match: (s: ListingStatus) => boolean }[] = [
  { key: 'all', labelKey: 'owner.filter.all', match: () => true },
  { key: 'active', labelKey: 'owner.filter.active', match: (s) => s === 'active' || s === 'reserved' },
  { key: 'pending', labelKey: 'owner.filter.pending', match: (s) => s === 'pending_verification' },
  { key: 'draft', labelKey: 'owner.filter.draft', match: (s) => s === 'draft' },
  { key: 'archived', labelKey: 'owner.filter.archived', match: (s) => ARCHIVED_STATUSES.includes(s) },
];

function StatusBadge({ status }: { status: ListingStatus }) {
  const { t } = useTranslation();
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.draft;
  return (
    <View className={cn('self-start rounded-pill px-2.5 py-1', s.className.split(' ')[0])}>
      <Caption className={cn('font-semibold', s.className.split(' ').slice(1).join(' '))}>
        {t(s.labelKey)}
      </Caption>
    </View>
  );
}

function CardAction({
  icon: Icon,
  label,
  tone = 'brand',
  onPress,
}: {
  icon: IconComponent;
  label: string;
  tone?: 'brand' | 'danger';
  onPress: () => void;
}) {
  const colors = useThemeColors();
  const color = tone === 'danger' ? colors.danger : colors.brand.primary;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-1.5 rounded-field px-3 py-2"
      style={({ pressed }) => (pressed ? { opacity: 0.55 } : undefined)}
    >
      <Icon size={15} color={color} strokeWidth={2} />
      <Caption className={cn('font-semibold', tone === 'danger' ? 'text-danger' : 'text-brand-primary')}>
        {label}
      </Caption>
    </Pressable>
  );
}

function ListingCard({
  listing,
  renewal,
  onSubmit,
  onDelete,
  onBoost,
  onView,
  onEdit,
  onRenew,
  onEndDiscount,
}: {
  listing: MyListing;
  renewal: RenewalState;
  onSubmit: () => void;
  onDelete: () => void;
  onBoost: () => void;
  onView: () => void;
  onEdit: () => void;
  onRenew: () => void;
  onEndDiscount: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  // Every one of the owner's own listings opens the owner detail screen
  // (not the public listing page), regardless of status.
  const canEdit = ['draft', 'pending_verification', 'active'].includes(listing.status);
  const discountActive = isDiscountActive(listing);
  const discountPct = discountPercent(listing);

  return (
    <View className="overflow-hidden rounded-card border border-card-border bg-card-bg shadow-sm">
      <Pressable
        accessibilityRole="button"
        onPress={onView}
        className="flex-row gap-3 p-3"
        style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
      >
        {listing.coverUrl ? (
          <Image
            source={{ uri: listing.coverUrl }}
            style={{ width: 84, height: 84, borderRadius: 12 }}
            contentFit="cover"
            alt={`Photo of ${listing.title}`}
          />
        ) : (
          <View className="h-[84px] w-[84px] items-center justify-center rounded-[12px] bg-brand-tint">
            <Home size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
        )}
        <View className="flex-1 justify-between py-0.5">
          <View className="gap-1">
            <Body className="font-semibold" numberOfLines={1}>
              {listing.title}
            </Body>
            <Caption numberOfLines={1}>{listing.subcityName}</Caption>
            {discountActive ? (
              <View className="flex-row items-center gap-2">
                <Caption className="text-ink-muted line-through">
                  {formatPrice(listing.price, listing.purpose === 'sale' ? 'sale' : 'month')}
                </Caption>
                <Body className="text-[14px] font-bold text-danger">
                  {formatPrice(listing.discountPrice as number, listing.purpose === 'sale' ? 'sale' : 'month')}
                </Body>
              </View>
            ) : (
              <Body className="text-[14px] font-bold text-brand-dark">
                {formatPrice(listing.price, listing.purpose === 'sale' ? 'sale' : 'month')}
              </Body>
            )}
          </View>
          <View className="flex-row items-center gap-2">
            <StatusBadge status={listing.status} />
            {listing.isBoosted ? (
              <View className="flex-row items-center gap-1 rounded-pill bg-gold-bg px-2.5 py-1">
                <Sparkles size={11} color={colors.gold} strokeWidth={2.4} />
                <Caption className="font-semibold text-gold">{t('owner.featured')}</Caption>
              </View>
            ) : null}
            {discountActive ? (
              <View className="flex-row items-center gap-1 rounded-pill bg-danger-bg px-2.5 py-1">
                <Percent size={11} color={colors.danger} strokeWidth={2.4} />
                <Caption className="font-semibold text-danger">
                  {t('owner.discountBadge', { percent: String(discountPct ?? 0) })}
                </Caption>
              </View>
            ) : null}
          </View>
        </View>
        <View className="justify-center">
          <ChevronRight size={20} color={colors.ink.muted} strokeWidth={2} />
        </View>
      </Pressable>

      {/* Renewal warning / danger (active listings only). */}
      {renewal.needsRenewal ? <RenewalBanner state={renewal} /> : null}

      {/* Action bar — adapts to the listing status. */}
      <View className="flex-row flex-wrap items-center border-t border-card-border px-1.5 py-1">
        {canEdit ? <CardAction icon={Pencil} label={t('owner.action.edit')} onPress={onEdit} /> : null}
        {renewal.needsRenewal ? (
          <CardAction icon={RefreshCw} label={t('owner.action.renew')} onPress={onRenew} />
        ) : null}
        {listing.status === 'draft' ? (
          <CardAction icon={Send} label={t('owner.action.submit')} onPress={onSubmit} />
        ) : null}
        {listing.status === 'active' && !listing.isBoosted ? (
          <CardAction icon={Rocket} label={t('owner.action.boost')} onPress={onBoost} />
        ) : null}
        {discountActive ? (
          <CardAction icon={XCircle} label={t('owner.action.endDiscount')} tone="danger" onPress={onEndDiscount} />
        ) : null}
        <CardAction icon={Trash2} label={t('owner.action.delete')} tone="danger" onPress={onDelete} />
      </View>
    </View>
  );
}

export default function MyListingsScreen() {
  const redirectingBroker = useBrokerOwnerGuard();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const [listings, setListings] = useState<MyListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [filter, setFilter] = useState<FilterKey>('all');

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const rows = await fetchMyListings();
      setListings(rows);
      setError(undefined);
    } catch (err) {
      setError(friendlyListingError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load('initial');
    }, [load]),
  );

  const counts = useMemo(() => {
    const c: Record<FilterKey, number> = { all: 0, active: 0, pending: 0, draft: 0, archived: 0 };
    for (const l of listings) {
      c.all += 1;
      for (const f of FILTERS) {
        if (f.key !== 'all' && f.match(l.status)) c[f.key] += 1;
      }
    }
    return c;
  }, [listings]);

  const activeFilter = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];
  const visible = useMemo(
    () => listings.filter((l) => activeFilter.match(l.status)),
    [listings, activeFilter],
  );

  const { confirmSubmit, confirmRenew, confirmDelete, confirmEndDiscount } = useOwnerListingActions({
    onSubmitted: () => void load('refresh'),
    onRenewed: () => void load('refresh'),
    onDeleted: (listing) => setListings((prev) => prev.filter((l) => l.id !== listing.id)),
    onDiscountEnded: () => void load('refresh'),
  });

  // Broker sessions are redirected away by the guard above; render nothing meanwhile.
  if (redirectingBroker) return null;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="bg-card-bg">
        <ListScreenHeader
          title={t('owner.myListings')}
          onBack={() => router.back()}
          rightActions={
            <>
              <IconButton
                accessibilityLabel="View offers on your listings"
                onPress={() => router.push('/owner/offers')}
                className="bg-neutral-bg"
                icon={<Inbox size={20} color={colors.ink.DEFAULT} strokeWidth={2} />}
              />
              <IconButton
                accessibilityLabel={t('owner.newListingA11y')}
                onPress={() => router.push('/owner/new')}
                className="bg-brand-tint"
                icon={<Plus size={22} color={colors.brand.primary} strokeWidth={2.4} />}
              />
            </>
          }
        />

        {!loading && listings.length > 0 ? (
          <FilterTabBar
            items={FILTERS.map((f) => ({ key: f.key, label: t(f.labelKey), count: counts[f.key] }))}
            activeKey={filter}
            onChange={setFilter}
          />
        ) : null}
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : listings.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <Home size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Body className="text-center font-semibold">{t('owner.emptyTitle')}</Body>
          <Caption className="text-center leading-[17px]">{t('owner.emptyBody')}</Caption>
          {error ? <Caption className="text-center text-danger">{error}</Caption> : null}
          <Button
            label={t('owner.createFirstListing')}
            className="mt-1"
            leftIcon={<Plus size={17} color={colors.white} strokeWidth={2.4} />}
            onPress={() => router.push('/owner/new')}
          />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            padding: 20,
            paddingTop: 8,
            // Guarantees the last card clears Android's gesture/nav bar — `edges={['top']}`
            // above deliberately excludes the bottom inset, so it has to be added here.
            paddingBottom: Math.max(insets.bottom, 20) + 24,
            gap: 12,
          }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={colors.brand.primary} />
          }
        >
          {error ? <Caption className="text-danger">{error}</Caption> : null}
          {visible.length === 0 ? (
            <View className="items-center gap-1 py-16">
              <Caption className="text-center">
                {t('owner.noFilterListings', { filter: t(activeFilter.labelKey).toLowerCase() })}
              </Caption>
            </View>
          ) : (
            visible.map((listing, i) => (
              <AnimatedItem key={listing.id} index={i}>
                <ListingCard
                  listing={listing}
                  renewal={getRenewalState(listing)}
                  onView={() => router.push({ pathname: '/owner/[id]', params: { id: listing.id } })}
                  onEdit={() => router.push({ pathname: '/owner/new', params: { id: listing.id } })}
                  onRenew={() => confirmRenew(listing)}
                  onSubmit={() => confirmSubmit(listing)}
                  onDelete={() => confirmDelete(listing)}
                  onEndDiscount={() => confirmEndDiscount(listing)}
                  onBoost={() =>
                    router.push({
                      pathname: '/owner/boost',
                      params: { listingId: listing.id, title: listing.title },
                    })
                  }
                />
              </AnimatedItem>
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
