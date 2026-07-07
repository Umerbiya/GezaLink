import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  Home,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AnimatedItem } from '@/components/ui/animated-item';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatPrice } from '@/lib/format';
import { getRenewalState, type RenewalState } from '@/lib/renewal';
import {
  deleteListing,
  fetchMyListings,
  friendlyListingError,
  renewListing,
  submitListingForReview,
} from '@/services/supabase/owner-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import type { ListingStatus, MyListing } from '@/types/listing-management';

const STATUS_STYLE: Record<ListingStatus, { label: string; className: string }> = {
  draft: { label: 'Draft', className: 'bg-card-border text-ink-secondary' },
  pending_verification: { label: 'In review', className: 'bg-gold-bg text-gold' },
  active: { label: 'Live', className: 'bg-brand-primary text-white' },
  rented: { label: 'Rented', className: 'bg-card-border text-ink-secondary' },
  sold: { label: 'Sold', className: 'bg-card-border text-ink-secondary' },
  expired: { label: 'Expired', className: 'bg-card-border text-ink-secondary' },
  closed: { label: 'Closed', className: 'bg-card-border text-ink-secondary' },
};

// Status filter tabs (the "nav bar"). `pending` groups listings awaiting admin
// approval — both freshly submitted and edited-live listings land here.
type FilterKey = 'all' | 'active' | 'pending' | 'draft' | 'archived';

const ARCHIVED_STATUSES: ListingStatus[] = ['rented', 'sold', 'expired', 'closed'];

const FILTERS: { key: FilterKey; label: string; match: (s: ListingStatus) => boolean }[] = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'active', label: 'Live', match: (s) => s === 'active' },
  { key: 'pending', label: 'Pending', match: (s) => s === 'pending_verification' },
  { key: 'draft', label: 'Drafts', match: (s) => s === 'draft' },
  { key: 'archived', label: 'Archived', match: (s) => ARCHIVED_STATUSES.includes(s) },
];

function StatusBadge({ status }: { status: ListingStatus }) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.draft;
  return (
    <View className={cn('self-start rounded-pill px-2.5 py-1', s.className.split(' ')[0])}>
      <Caption className={cn('font-semibold', s.className.split(' ').slice(1).join(' '))}>
        {s.label}
      </Caption>
    </View>
  );
}

function RenewalBanner({ state }: { state: RenewalState }) {
  const colors = useThemeColors();
  const danger = state.level === 'danger';
  return (
    <View
      className={cn(
        'flex-row items-start gap-2 px-3 py-2.5',
        danger ? 'bg-danger-bg' : 'bg-gold-bg',
      )}
    >
      <AlertTriangle
        size={15}
        color={danger ? colors.danger : colors.gold}
        strokeWidth={2.2}
        style={{ marginTop: 1 }}
      />
      <View className="flex-1">
        <Caption className={cn('font-semibold', danger ? 'text-danger' : 'text-gold')}>
          {state.title}
        </Caption>
        <Caption className={cn('mt-0.5 leading-[16px]', danger ? 'text-danger' : 'text-gold')}>
          {state.message}
        </Caption>
      </View>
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
}: {
  listing: MyListing;
  renewal: RenewalState;
  onSubmit: () => void;
  onDelete: () => void;
  onBoost: () => void;
  onView: () => void;
  onEdit: () => void;
  onRenew: () => void;
}) {
  const colors = useThemeColors();
  // Only published (active) listings exist in the public detail view, so only
  // those are tappable to open their detail page.
  const canView = listing.status === 'active';
  const canEdit = ['draft', 'pending_verification', 'active'].includes(listing.status);

  return (
    <View className="overflow-hidden rounded-card border border-card-border bg-card-bg">
      <Pressable
        accessibilityRole={canView ? 'button' : undefined}
        disabled={!canView}
        onPress={onView}
        className="flex-row gap-3 p-3"
        style={({ pressed }) => (pressed && canView ? { opacity: 0.7 } : undefined)}
      >
        {listing.coverUrl ? (
          <Image
            source={{ uri: listing.coverUrl }}
            style={{ width: 84, height: 84, borderRadius: 12 }}
            contentFit="cover"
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
            <Body className="text-[14px] font-bold text-brand-dark">
              {formatPrice(listing.price, listing.purpose === 'sale' ? 'sale' : 'month')}
            </Body>
          </View>
          <View className="flex-row items-center gap-2">
            <StatusBadge status={listing.status} />
            {listing.isBoosted ? (
              <View className="flex-row items-center gap-1 rounded-pill bg-gold-bg px-2.5 py-1">
                <Sparkles size={11} color={colors.gold} strokeWidth={2.4} />
                <Caption className="font-semibold text-gold">Featured</Caption>
              </View>
            ) : null}
          </View>
        </View>
        {canView ? (
          <View className="justify-center">
            <ChevronRight size={20} color={colors.ink.muted} strokeWidth={2} />
          </View>
        ) : null}
      </Pressable>

      {/* Renewal warning / danger (active listings only). */}
      {renewal.needsRenewal ? <RenewalBanner state={renewal} /> : null}

      {/* Action bar — adapts to the listing status. */}
      <View className="flex-row flex-wrap items-center border-t border-card-border px-1.5 py-1">
        {canEdit ? <CardAction icon={Pencil} label="Edit" onPress={onEdit} /> : null}
        {renewal.needsRenewal ? (
          <CardAction icon={RefreshCw} label="Renew" onPress={onRenew} />
        ) : null}
        {listing.status === 'draft' ? (
          <CardAction icon={Send} label="Submit" onPress={onSubmit} />
        ) : null}
        {listing.status === 'active' && !listing.isBoosted ? (
          <CardAction icon={Rocket} label="Boost" onPress={onBoost} />
        ) : null}
        <CardAction icon={Trash2} label="Delete" tone="danger" onPress={onDelete} />
      </View>
    </View>
  );
}

export default function MyListingsScreen() {
  const colors = useThemeColors();
  const router = useRouter();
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

  const handleSubmit = (listing: MyListing) => {
    Alert.alert('Submit for review', `Send "${listing.title}" for review and publishing?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Submit',
        onPress: async () => {
          try {
            await submitListingForReview(listing.id);
            void load('refresh');
          } catch (err) {
            Alert.alert('Could not submit', friendlyListingError(err));
          }
        },
      },
    ]);
  };

  const handleRenew = (listing: MyListing) => {
    Alert.alert('Renew listing', `Renew "${listing.title}" for another 30 days?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Renew',
        onPress: async () => {
          try {
            await renewListing(listing.id);
            void load('refresh');
          } catch (err) {
            Alert.alert('Could not renew', friendlyListingError(err));
          }
        },
      },
    ]);
  };

  const handleDelete = (listing: MyListing) => {
    Alert.alert('Delete listing', `Delete "${listing.title}"? This can't be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteListing(listing.id);
            setListings((prev) => prev.filter((l) => l.id !== listing.id));
          } catch (err) {
            Alert.alert('Could not delete', friendlyListingError(err));
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center justify-between px-4 pb-1 pt-2">
        <View className="flex-row items-center gap-2">
          <IconButton
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
          />
          <Heading level="h3">My Listings</Heading>
        </View>
        <IconButton
          accessibilityLabel="New listing"
          onPress={() => router.push('/owner/new')}
          icon={<Plus size={22} color={colors.brand.primary} strokeWidth={2.4} />}
        />
      </View>

      {/* Status filter nav bar. */}
      {!loading && listings.length > 0 ? (
        <View className="pb-1">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingVertical: 6 }}
          >
            {FILTERS.map((f) => {
              const selected = f.key === filter;
              return (
                <Pressable
                  key={f.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setFilter(f.key)}
                  className={cn(
                    'flex-row items-center gap-1.5 rounded-pill border px-3.5 py-1.5',
                    selected ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
                  )}
                  style={({ pressed }) => (pressed ? { opacity: 0.8 } : undefined)}
                >
                  <Caption className={cn('font-semibold', selected ? 'text-white' : 'text-ink')}>
                    {f.label}
                  </Caption>
                  <View
                    className={cn(
                      'min-w-[18px] items-center rounded-pill px-1.5',
                      selected ? 'bg-white/25' : 'bg-neutral-bg',
                    )}
                  >
                    <Caption className={cn('text-[11px] font-bold', selected ? 'text-white' : 'text-ink-secondary')}>
                      {counts[f.key]}
                    </Caption>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : listings.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <Home size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Body className="text-center font-semibold">List your property</Body>
          <Caption className="text-center leading-[17px]">
            Publish your own home or plot on Gezalink. Create a listing, submit it for review, and
            reach thousands of tenants and buyers.
          </Caption>
          {error ? <Caption className="text-center text-danger">{error}</Caption> : null}
          <Button
            label="Create your first listing"
            className="mt-1"
            leftIcon={<Plus size={17} color={colors.white} strokeWidth={2.4} />}
            onPress={() => router.push('/owner/new')}
          />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 12 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={colors.brand.primary} />
          }
        >
          {error ? <Caption className="text-danger">{error}</Caption> : null}
          {visible.length === 0 ? (
            <View className="items-center gap-1 py-16">
              <Caption className="text-center">No {activeFilter.label.toLowerCase()} listings.</Caption>
            </View>
          ) : (
            visible.map((listing, i) => (
              <AnimatedItem key={listing.id} index={i}>
                <ListingCard
                  listing={listing}
                  renewal={getRenewalState(listing)}
                  onView={() => router.push({ pathname: '/listing/[id]', params: { id: listing.id } })}
                  onEdit={() => router.push({ pathname: '/owner/new', params: { id: listing.id } })}
                  onRenew={() => handleRenew(listing)}
                  onSubmit={() => handleSubmit(listing)}
                  onDelete={() => handleDelete(listing)}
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
