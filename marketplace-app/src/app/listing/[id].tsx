import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  BadgeCheck,
  Bath,
  BedDouble,
  Check,
  Flag,
  Heart,
  Lock,
  MapPin,
  Maximize,
  MessageCircle,
  Phone,
  Send,
  Share2,
  Zap,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { trackEvent } from '@/lib/telemetry';
import { ContactAgentSheet } from '@/components/contact-agent-sheet';
import { PropertyCard } from '@/components/property-card';
import { Collapsible } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { ListingGallery } from '@/components/listing-gallery';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { formatPrice } from '@/lib/format';
import { useApplications } from '@/providers/applications-provider';
import { useFavorites } from '@/providers/favorites-provider';
import { useListings } from '@/providers/listings-provider';
import { fetchSupabaseListingById } from '@/services/supabase/listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import type { Property } from '@/types/property';

function Stat({ icon: Icon, value, label }: { icon: IconComponent; value: string; label: string }) {
  const colors = useThemeColors();
  return (
    <View className="flex-1 items-center gap-1 rounded-field bg-card-bg py-3">
      <Icon size={20} color={colors.brand.primary} strokeWidth={2} />
      <Text className="text-[15px] font-semibold text-ink">{value}</Text>
      <Caption>{label}</Caption>
    </View>
  );
}

const openUrl = (url: string) =>
  Linking.openURL(url).catch(() => Alert.alert('Unable to open link', 'Please try again later.'));

/** Height of the gallery header. */
const GALLERY_HEIGHT = 320;

export default function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { applications } = useApplications();
  const { getById, hydrated, query } = useListings();
  const colors = useThemeColors();
  const [sheetOpen, setSheetOpen] = useState(false);

  const providerListing = typeof id === 'string' ? getById(id) : undefined;
  // Fallback: when a listing isn't in the in-memory feed (e.g. opened from
  // "My Listings" right after publishing, before the feed refreshes), fetch it
  // directly by id so the detail still renders.
  const [remoteListing, setRemoteListing] = useState<Property | null>(null);
  const [remoteDone, setRemoteDone] = useState(false);
  const listing = providerListing ?? remoteListing ?? undefined;
  const viewedId = listing?.id;

  useEffect(() => {
    if (viewedId) trackEvent({ name: 'listing_viewed', listingId: viewedId });
  }, [viewedId]);

  useEffect(() => {
    if (!hydrated || providerListing || typeof id !== 'string') return;
    let active = true;
    void (async () => {
      try {
        const r = await fetchSupabaseListingById(id);
        if (active) setRemoteListing(r);
      } catch {
        /* leave listing undefined → "not found" */
      } finally {
        if (active) setRemoteDone(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [hydrated, providerListing, id]);

  // Still resolving: not hydrated yet, or we may still fetch a non-feed listing.
  if (!hydrated || (!providerListing && !remoteListing && !remoteDone)) {
    return (
      <View className="flex-1 bg-neutral-bg">
        <Skeleton className="h-80 w-full rounded-none" />
        <View className="gap-3 p-5">
          <Skeleton className="h-7 w-1/2" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-2 h-24 w-full" />
        </View>
      </View>
    );
  }

  if (!listing) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-neutral-bg p-8">
        <Body className="font-semibold">Listing not found</Body>
        <Button label="Go back" variant="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const images = listing.images?.length ? listing.images : [listing.coverImage];
  const gated = listing.price >= appConfig.antiLeakageThresholdEtb;
  const fav = isFavorite(listing.id);
  const agent = listing.listedBy;
  const hasApplied = applications.some((a) => a.listingId === listing.id);
  const waNumber = agent?.whatsapp ?? agent?.phone.replace(/^0/, '251');
  const tgHandle = agent?.telegram;
  const initials = agent
    ? agent.name
      .split(' ')
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
    : '';

  const similar = query({ types: [listing.type] })
    .filter((p) => p.id !== listing.id)
    .slice(0, 6);

  const shareListing = () => {
    void Share.share({
      message: `${listing.title} — ${formatPrice(listing.price, listing.priceUnit)} in ${listing.subcity}, ${listing.city}. On Gezalink.`,
    });
  };

  const reportListing = () => {
    Alert.alert('Report listing', 'Report this listing as inaccurate or suspicious?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Report',
        style: 'destructive',
        onPress: () => Alert.alert('Thanks', 'Our team will review this listing.'),
      },
    ]);
  };

  return (
    <View className="flex-1 bg-neutral-bg">
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: 140 }}
      >
        {/* Gallery header */}
        <ListingGallery images={images} height={GALLERY_HEIGHT} />

        <View className="gap-5 p-5">
          {/* Badges + price */}
          <View className="gap-3">
            <View className="flex-row flex-wrap gap-2">
              <Badge tone="neutral" label={listing.type} />
              {listing.boosted ? (
                <Badge
                  tone="gold"
                  label="Boosted"
                  icon={<Zap size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
              {listing.verified ? (
                <Badge
                  tone="brand"
                  label="Verified"
                  icon={<BadgeCheck size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
            </View>
            <Heading level="h1">{formatPrice(listing.price, listing.priceUnit)}</Heading>
            <Body className="text-[17px] font-semibold leading-[24px]">{listing.title}</Body>
            <View className="flex-row items-center gap-1.5">
              <MapPin size={15} color={colors.ink.muted} strokeWidth={2} />
              <Caption className="text-ink-secondary">
                {listing.subcity}, {listing.city}
              </Caption>
            </View>
          </View>

          {/* Demotion notice (§5.3) */}
          {listing.isDemoted ? (
            <View className="rounded-field bg-brand-light px-3 py-2.5">
              <Caption className="text-ink-secondary">
                This listing hasn&apos;t been renewed recently and may be out of date.
              </Caption>
            </View>
          ) : null}

          {/* Stats */}
          <View className="flex-row gap-3">
            {listing.beds > 0 ? <Stat icon={BedDouble} value={`${listing.beds}`} label="Beds" /> : null}
            {listing.baths > 0 ? <Stat icon={Bath} value={`${listing.baths}`} label="Baths" /> : null}
            <Stat icon={Maximize} value={`${listing.areaSqm}`} label="m² area" />
          </View>

          {/* Description (collapsible) */}
          {listing.description ? (
            <Collapsible title="About this property">
              <Body muted className="leading-[22px]">
                {listing.description}
              </Body>
            </Collapsible>
          ) : null}

          {/* Amenities (collapsible) */}
          {listing.amenities?.length ? (
            <Collapsible title="Amenities">
              <View className="flex-row flex-wrap gap-2">
                {listing.amenities.map((a) => (
                  <View
                    key={a}
                    className="flex-row items-center gap-1.5 rounded-pill border border-card-border bg-card-bg px-3 py-2"
                  >
                    <Check size={14} color={colors.brand.primary} strokeWidth={2.5} />
                    <Text className="text-[13px] font-medium text-ink-secondary">{a}</Text>
                  </View>
                ))}
              </View>
            </Collapsible>
          ) : null}

          {/* Listed by */}
          {agent ? (
            <View className="gap-3">
              <Heading level="h3">Listed by</Heading>
              <View className="flex-row items-center gap-3 rounded-card border border-card-border bg-card-bg p-4">
                <View className="h-12 w-12 items-center justify-center rounded-full bg-brand-tint">
                  <Text className="text-[15px] font-bold text-brand-dark">{initials}</Text>
                </View>
                <View className="flex-1">
                  <Body className="font-semibold">{agent.name}</Body>
                  <Caption className="mt-0.5 capitalize">
                    {agent.role}
                    {agent.tier ? ` · ${agent.tier}` : ''}
                  </Caption>
                </View>
                {agent.tier === 'premium' || agent.tier === 'verified' ? (
                  <BadgeCheck size={20} color={colors.brand.primary} strokeWidth={2} />
                ) : null}
              </View>
            </View>
          ) : null}

          {/* Similar listings */}
          {similar.length > 0 ? (
            <View className="gap-3">
              <Heading level="h3">Similar listings</Heading>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 16, paddingRight: 4 }}
              >
                {similar.map((p, i) => (
                  <PropertyCard
                    key={p.id}
                    index={i}
                    property={p}
                    favorite={isFavorite(p.id)}
                    onToggleFavorite={() => toggleFavorite(p.id)}
                    onPress={() => router.push({ pathname: '/listing/[id]', params: { id: p.id } })}
                    className="w-72"
                  />
                ))}
              </ScrollView>
            </View>
          ) : null}

          {/* Report */}
          <Pressable
            accessibilityRole="button"
            onPress={reportListing}
            className="flex-row items-center justify-center gap-1.5 py-1"
          >
            <Flag size={14} color={colors.ink.muted} strokeWidth={2} />
            <Caption className="text-ink-muted">Report this listing</Caption>
          </Pressable>
        </View>
      </ScrollView>

      {/* Pinned header controls — stay fixed above the gallery. */}
      <View
        style={{ paddingTop: insets.top + 8 }}
        className="absolute left-0 right-0 top-0 flex-row items-center justify-between px-4"
      >
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          className="bg-card-bg/90"
          icon={<ArrowLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <View className="flex-row items-center gap-2">
          <IconButton
            accessibilityLabel="Share listing"
            onPress={shareListing}
            className="bg-card-bg/90"
            icon={<Share2 size={19} color={colors.ink.DEFAULT} strokeWidth={2} />}
          />
          <IconButton
            accessibilityLabel={fav ? 'Remove from favorites' : 'Add to favorites'}
            onPress={() => toggleFavorite(listing.id)}
            className="bg-card-bg/90"
            icon={
              <Heart
                size={20}
                strokeWidth={2}
                color={fav ? colors.danger : colors.ink.DEFAULT}
                fill={fav ? colors.danger : 'transparent'}
              />
            }
          />
        </View>
      </View>

      {/* Sticky contact bar — hidden while the lead sheet is open so it doesn't
          peek through the modal overlay and duplicate the in-sheet CTA. */}
      {!sheetOpen ? (
        <View
          style={{ paddingBottom: insets.bottom + 12 }}
          className="absolute bottom-0 left-0 right-0 border-t border-card-border bg-card-bg px-5 pt-3"
        >
          {gated ? (
            <View className="gap-2">
              {hasApplied ? (
                <View className="flex-row items-center gap-1.5">
                  <BadgeCheck size={13} color={colors.brand.primary} strokeWidth={2} />
                  <Caption className="text-brand-dark">
                    You&apos;ve applied — tap to reach the agent.
                  </Caption>
                </View>
              ) : (
                <View className="flex-row items-center gap-1.5">
                  <Lock size={13} color={colors.ink.muted} strokeWidth={2} />
                  <Caption>Direct contact is protected on high-value listings.</Caption>
                </View>
              )}
              {hasApplied ? (
                <Button
                  label="Application Sent"
                  variant="secondary"
                  size="lg"
                  leftIcon={<BadgeCheck size={18} color={colors.brand.dark} strokeWidth={2} />}
                  onPress={() => setSheetOpen(true)}
                />
              ) : (
                <Button label="Contact Agent" size="lg" onPress={() => setSheetOpen(true)} />
              )}
            </View>
          ) : (
            <View className="gap-2">
              <View className="flex-row gap-3">
                {waNumber ? (
                  <Button
                    label="WhatsApp"
                    variant="secondary"
                    size="lg"
                    className="flex-1"
                    leftIcon={<MessageCircle size={18} color={colors.brand.dark} strokeWidth={2} />}
                    onPress={() => openUrl(`https://wa.me/${waNumber.replace(/\D/g, '')}`)}
                  />
                ) : null}
                {tgHandle ? (
                  <Button
                    label="Telegram"
                    variant="secondary"
                    size="lg"
                    className="flex-1"
                    leftIcon={<Send size={18} color={colors.brand.dark} strokeWidth={2} />}
                    onPress={() => openUrl(`https://t.me/${tgHandle.replace(/^@/, '')}`)}
                  />
                ) : null}
              </View>
              <Button
                label="Call"
                size="lg"
                leftIcon={<Phone size={18} color={colors.white} strokeWidth={2} />}
                onPress={() => openUrl(`tel:${agent?.phone ?? ''}`)}
              />
            </View>
          )}
        </View>
      ) : null}

      <ContactAgentSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        property={listing}
      />
    </View>
  );
}
