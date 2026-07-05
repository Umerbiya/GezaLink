import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { ArrowLeft, Home, Plus, Rocket, Send, Sparkles, Trash2 } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AnimatedItem } from '@/components/ui/animated-item';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatPrice } from '@/lib/format';
import {
  deleteListing,
  fetchMyListings,
  friendlyListingError,
  submitListingForReview,
} from '@/services/supabase/owner-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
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

function ListingCard({
  listing,
  onSubmit,
  onDelete,
  onBoost,
}: {
  listing: MyListing;
  onSubmit: () => void;
  onDelete: () => void;
  onBoost: () => void;
}) {
  const colors = useThemeColors();
  return (
    <View className="overflow-hidden rounded-card border border-card-border bg-card-bg">
      <View className="flex-row gap-3 p-3">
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
      </View>

      {listing.status === 'draft' ? (
        <View className="flex-row border-t border-card-border">
          <Pressable
            accessibilityRole="button"
            onPress={onSubmit}
            className="flex-1 flex-row items-center justify-center gap-2 border-r border-card-border py-3"
            style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
          >
            <Send size={16} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="font-semibold text-brand-primary">Submit for review</Caption>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onDelete}
            className="flex-row items-center justify-center gap-2 px-5 py-3"
            style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
          >
            <Trash2 size={16} color={colors.danger} strokeWidth={2} />
            <Caption className="font-semibold text-danger">Delete</Caption>
          </Pressable>
        </View>
      ) : listing.status === 'active' && !listing.isBoosted ? (
        <Pressable
          accessibilityRole="button"
          onPress={onBoost}
          className="flex-row items-center justify-center gap-2 border-t border-card-border py-3"
          style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
        >
          <Rocket size={16} color={colors.brand.primary} strokeWidth={2} />
          <Caption className="font-semibold text-brand-primary">Boost this listing</Caption>
        </Pressable>
      ) : null}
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
          contentContainerStyle={{ padding: 20, gap: 12 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={colors.brand.primary} />
          }
        >
          {error ? <Caption className="text-danger">{error}</Caption> : null}
          {listings.map((listing, i) => (
            <AnimatedItem key={listing.id} index={i}>
              <ListingCard
                listing={listing}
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
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
