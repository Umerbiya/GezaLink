import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowUpDown,
  BadgeCheck,
  Bath,
  BedDouble,
  Building,
  Building2,
  Camera,
  Car,
  Check,
  Compass,
  CookingPot,
  DoorOpen,
  Droplet,
  Dumbbell,
  Flag,
  Flame,
  GraduationCap,
  HardHat,
  Headset,
  Heart,
  Home,
  Hospital,
  Layers,
  Lock,
  MapPin,
  Maximize,
  MessageCircle,
  Navigation,
  Phone,
  Send,
  ShieldCheck,
  Share2,
  Snowflake,
  Sofa,
  Store,
  Sun,
  Tag,
  Trees,
  Tv,
  UtensilsCrossed,
  WashingMachine,
  Waves,
  Wifi,
  Zap,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { trackEvent } from '@/lib/telemetry';
import { ListingMapView } from '@/components/listing-map-view';
import { OfferSheet } from '@/components/offer-sheet';
import { ReportSheet } from '@/components/report-sheet';
import { TrustStrip } from '@/components/trust-strip';
import { PropertyCard } from '@/components/property-card';
import { Collapsible } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { ListingGallery } from '@/components/listing-gallery';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import type { MessageKey } from '@/i18n/messages';
import { formatFloor, formatPrice, formatPriceCompact } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useFavorites } from '@/providers/favorites-provider';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { createContactAttempt } from '@/services/contact';
import { fetchSupabaseListingById } from '@/services/supabase/listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { ConstructionStatus, Property } from '@/types/property';
import type { IconComponent } from '@/types/icon';

// Keyed by lowercased amenity label so lookups tolerate casing/spacing variants
// from user-authored tags. Custom/unknown tags fall back to a neutral check icon.
const AMENITY_ICONS: Record<string, IconComponent> = {
  parking: Car,
  generator: Zap,
  'water tank': Droplet,
  water: Droplet,
  elevator: ArrowUpDown,
  lift: ArrowUpDown,
  security: ShieldCheck,
  cctv: Camera,
  balcony: DoorOpen,
  furnished: Sofa,
  wifi: Wifi,
  internet: Wifi,
  'air conditioning': Snowflake,
  ac: Snowflake,
  heating: Flame,
  kitchen: UtensilsCrossed,
  gym: Dumbbell,
  pool: Waves,
  'swimming pool': Waves,
  laundry: WashingMachine,
  washer: WashingMachine,
  tv: Tv,
  garden: Trees,
  terrace: Sun,
};

function AmenityCard({ label }: { label: string }) {
  const colors = useThemeColors();
  // Member-access (not a call) so the resolved value stays a stable component reference.
  const Icon = AMENITY_ICONS[label.trim().toLowerCase()] ?? Check;
  return (
    <View className="grow basis-[47%] flex-row items-center gap-2.5 rounded-field border border-card-border bg-card-bg p-3">
      <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
        <Icon size={17} color={colors.brand.primary} strokeWidth={2} />
      </View>
      <Body className="flex-1 font-medium" numberOfLines={2}>
        {label}
      </Body>
    </View>
  );
}

const CONSTRUCTION_LABEL_KEY: Record<ConstructionStatus, MessageKey> = {
  ready_to_move: 'listing.constructionReady',
  under_construction: 'listing.constructionUnderConstruction',
  off_plan: 'listing.constructionOffPlan',
};

/** Labelled key/value cell for the property Details grid. */
function DetailCard({ icon: Icon, label, value }: { icon: IconComponent; label: string; value: string }) {
  const colors = useThemeColors();
  return (
    <View className="grow basis-[47%] gap-1.5 rounded-field border border-card-border bg-card-bg p-3.5">
      <View className="flex-row items-center gap-1.5">
        <Icon size={14} color={colors.ink.muted} strokeWidth={2} />
        <Caption className="uppercase tracking-wide">{label}</Caption>
      </View>
      <Body className="font-semibold" numberOfLines={1}>
        {value}
      </Body>
    </View>
  );
}

/** A neighborhood category (schools/hospitals/markets) with its facility names as chips. */
function NeighborhoodRow({ icon: Icon, label, names }: { icon: IconComponent; label: string; names: string[] }) {
  const colors = useThemeColors();
  return (
    <View className="gap-2 rounded-field border border-card-border bg-card-bg p-3.5">
      <View className="flex-row items-center gap-1.5">
        <Icon size={14} color={colors.ink.muted} strokeWidth={2} />
        <Caption className="uppercase tracking-wide">{label}</Caption>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {names.map((name) => (
          <View key={name} className="rounded-full bg-brand-tint px-3 py-1">
            <Caption className="font-medium text-brand-dark">{name}</Caption>
          </View>
        ))}
      </View>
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
      <Text className="text-[16px] font-bold text-ink">{value}</Text>
      <Text className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</Text>
    </View>
  );
}

const openUrl = (url: string, errorTitle: string, errorBody: string) =>
  Linking.openURL(url).catch(() => Alert.alert(errorTitle, errorBody));

/**
 * Open Telegram directly in the app using the native tg:// deep link scheme.
 * - Phone numbers (e.g. "+251979172625") → tg://resolve?phone=251979172625
 * - Usernames (e.g. "@handle" or "handle") → tg://resolve?domain=handle
 * Falls back to https://t.me/ if the app is not installed.
 */
const openTelegram = async (target: string, errorTitle: string, errorBody: string) => {
  const cleaned = target.replace(/^@/, '').replace(/^\+/, '');
  // Phone numbers are all digits (after stripping +)
  const isPhone = /^\d+$/.test(cleaned);
  const deepLink = isPhone
    ? `tg://resolve?phone=${cleaned}`
    : `tg://resolve?domain=${cleaned}`;
  const webLink = isPhone
    ? `https://t.me/+${cleaned}`
    : `https://t.me/${cleaned}`;

  const canOpen = await Linking.canOpenURL(deepLink).catch(() => false);
  if (canOpen) {
    await Linking.openURL(deepLink).catch(() => openUrl(webLink, errorTitle, errorBody));
  } else {
    openUrl(webLink, errorTitle, errorBody);
  }
};

/** Height of the gallery header. */
const GALLERY_HEIGHT = 320;

export default function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { getById, hydrated, query } = useListings();
  const { user } = useAuth();
  const colors = useThemeColors();
  const { colorScheme } = useColorScheme();
  const { t } = useTranslation();
  const [calling, setCalling] = useState<'call' | 'whatsapp' | 'telegram' | null>(null);
  const [showOffer, setShowOffer] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const linkErrorTitle = t('about.linkError');
  const linkErrorBody = t('about.linkErrorBody');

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
        <Body className="font-semibold">{t('listing.notFound')}</Body>
        <Button label={t('common.goBack')} variant="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const images = listing.images?.length ? listing.images : [listing.coverImage];
  const gated = listing.price >= appConfig.antiLeakageThresholdEtb;
  const fav = isFavorite(listing.id);
  const agent = listing.listedBy;
  const waNumber = agent?.whatsapp ?? agent?.phone.replace(/^0/, '251');
  const tgHandle = agent?.telegram ?? agent?.phone.replace(/^0/, '+251');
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

  // Professional key/value grid. Each entry is included only when its data exists, so the
  // grid never shows blank or placeholder cells (floor is meaningless for land).
  const details: { key: string; icon: IconComponent; label: string; value: string }[] = [
    {
      key: 'purpose',
      icon: Home,
      label: t('listing.purpose'),
      value: listing.priceUnit === 'sale' ? t('listing.forSale') : t('listing.forRent'),
    },
    { key: 'type', icon: Building2, label: t('listing.propertyType'), value: listing.type },
    ...(listing.type !== 'Land' && listing.floor != null
      ? [{ key: 'floor', icon: Layers, label: t('listing.floor'), value: formatFloor(listing.floor) }]
      : []),
    ...(listing.constructionStatus
      ? [
          {
            key: 'construction',
            icon: HardHat,
            label: t('listing.construction'),
            value: t(CONSTRUCTION_LABEL_KEY[listing.constructionStatus]),
          },
        ]
      : []),
    { key: 'city', icon: Building, label: t('listing.city'), value: listing.city },
    { key: 'subcity', icon: MapPin, label: t('listing.subcity'), value: listing.subcity },
    ...(listing.woreda
      ? [{ key: 'woreda', icon: Navigation, label: t('listing.woreda'), value: listing.woreda }]
      : []),
    ...(listing.isNegotiable
      ? [{ key: 'negotiable', icon: Tag, label: t('listing.negotiable'), value: t('listing.negotiableYes') }]
      : []),
  ];

  // Neighborhood facility names — a category is shown only when it carries names.
  const neighborhood: { key: string; icon: IconComponent; label: string; names: string[] }[] = [
    ...(listing.nearbySchools?.length
      ? [{ key: 'schools', icon: GraduationCap, label: t('listing.nearbySchools'), names: listing.nearbySchools }]
      : []),
    ...(listing.nearbyHospitals?.length
      ? [{ key: 'hospitals', icon: Hospital, label: t('listing.nearbyHospitals'), names: listing.nearbyHospitals }]
      : []),
    ...(listing.nearbyMarkets?.length
      ? [{ key: 'markets', icon: Store, label: t('listing.nearbyMarkets'), names: listing.nearbyMarkets }]
      : []),
  ];

  const shareListing = () => {
    void Share.share({
      message: t('listing.shareMessage', {
        title: listing.title,
        price: formatPrice(listing.price, listing.priceUnit),
        subcity: listing.subcity,
        city: listing.city,
      }),
    });
  };

  // Managed marketplace (pr.md Stage 1–2): high-value listings expose only a
  // "Call GezaLink" button. Record a ContactAttempt, then launch the dialer to the
  // call center — the operator (not the app) creates the Lead once the tenant calls.
  const handleCallGezaLink = async () => {
    if (calling) return;
    setCalling('call');
    try {
      const res = await createContactAttempt(listing.id);
      trackEvent({ name: 'contact_agent_submitted', listingId: listing.id });
      await Linking.openURL(`tel:${res.callCenterPhone}`).catch(() =>
        Alert.alert(
          t('appointments.callFailed'),
          t('appointments.callFailedBody', { phone: res.callCenterPhone }),
        ),
      );
    } finally {
      setCalling(null);
    }
  };

  const handleWhatsappGezaLink = async () => {
    if (calling) return;
    setCalling('whatsapp');
    try {
      const res = await createContactAttempt(listing.id);
      trackEvent({ name: 'contact_agent_submitted', listingId: listing.id, channel: 'whatsapp' });
      if (res.companyWhatsapp) {
        let waUrl = res.companyWhatsapp;
        if (!waUrl.startsWith('http')) waUrl = `https://wa.me/${waUrl.replace(/\D/g, '')}`;
        await openUrl(waUrl, linkErrorTitle, linkErrorBody);
      } else {
        Alert.alert(t('listing.notConfigured'), t('listing.whatsappNotConfigured'));
      }
    } finally {
      setCalling(null);
    }
  };

  const handleTelegramGezaLink = async () => {
    if (calling) return;
    setCalling('telegram');
    try {
      const res = await createContactAttempt(listing.id);
      trackEvent({ name: 'contact_agent_submitted', listingId: listing.id, channel: 'telegram' });
      if (res.companyTelegram) {
        await openTelegram(res.companyTelegram, linkErrorTitle, linkErrorBody);
      } else {
        Alert.alert(t('listing.notConfigured'), t('listing.telegramNotConfigured'));
      }
    } finally {
      setCalling(null);
    }
  };

  const handleSendOffer = () => {
    if (!user) {
      Alert.alert('Sign in required', 'Please sign in to send an offer.');
      return;
    }
    setShowOffer(true);
  };

  return (
    <View className="flex-1 bg-neutral-bg">
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: 180 }}
      >
        {/* Gallery header */}
        <ListingGallery images={images} video={listing.video} height={GALLERY_HEIGHT} />

        <View className="gap-5 p-5">
          {/* Badges + price */}
          <View className="gap-3">
            <View className="flex-row flex-wrap gap-2">
              <Badge tone="neutral" label={listing.type} />
              {listing.boosted ? (
                <Badge
                  tone="gold"
                  label={t('listing.boosted')}
                  icon={<Zap size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
              {listing.verified ? (
                <Badge
                  tone="brand"
                  label={t('listing.verified')}
                  icon={<BadgeCheck size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
              {listing.isNegotiable ? (
                <Badge
                  tone="gold"
                  label={t('listing.openToOffers')}
                  icon={<Tag size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
            </View>
            <Heading level="h2">{formatPriceCompact(listing.price, listing.priceUnit)}</Heading>
            <Body className="text-[16px] font-semibold">{listing.title}</Body>
            <View className="flex-row items-center gap-1.5">
              <MapPin size={14} color={colors.ink.muted} strokeWidth={2} />
              <Caption className="font-medium tracking-wide">
                {listing.subcity}, {listing.city}
              </Caption>
            </View>
          </View>

          {/* Demotion notice (§5.3) */}
          {listing.isDemoted ? (
            <View className="rounded-field bg-brand-light px-3 py-2.5">
              <Caption className="text-ink-secondary">{t('listing.demotedNotice')}</Caption>
            </View>
          ) : null}

          {/* Stats */}
          <View className="flex-row gap-3">
            {listing.beds > 0 ? (
              <Stat icon={BedDouble} value={`${listing.beds}`} label={t('listing.beds')} />
            ) : null}
            {listing.baths > 0 ? (
              <Stat icon={Bath} value={`${listing.baths}`} label={t('listing.baths')} />
            ) : null}
            {listing.kitchens != null && listing.kitchens > 0 ? (
              <Stat icon={CookingPot} value={`${listing.kitchens}`} label={t('listing.kitchens')} />
            ) : null}
            <Stat icon={Maximize} value={`${listing.areaSqm}`} label={t('listing.areaUnit')} />
          </View>

          {/* Details grid */}
          <View className="gap-3">
            <Heading level="h3">{t('listing.details')}</Heading>
            <View className="flex-row flex-wrap gap-3">
              {details.map((d) => (
                <DetailCard key={d.key} icon={d.icon} label={d.label} value={d.value} />
              ))}
            </View>
          </View>

          {/* Description (collapsible) */}
          {listing.description ? (
            <Collapsible title={t('listing.aboutProperty')}>
              <Body muted className="leading-[22px]">
                {listing.description}
              </Body>
            </Collapsible>
          ) : null}

          {/* Amenities (collapsible) */}
          {listing.amenities?.length ? (
            <Collapsible title={t('listing.amenities')}>
              <View className="flex-row flex-wrap gap-3">
                {listing.amenities.map((a) => (
                  <AmenityCard key={a} label={a} />
                ))}
              </View>
            </Collapsible>
          ) : null}

          {/* Neighborhood */}
          {neighborhood.length > 0 ? (
            <View className="gap-3">
              <Heading level="h3">{t('listing.neighborhood')}</Heading>
              <View className="gap-3">
                {neighborhood.map((d) => (
                  <NeighborhoodRow key={d.key} icon={d.icon} label={d.label} names={d.names} />
                ))}
              </View>
            </View>
          ) : null}

          {/* Location map */}
          {listing.lat != null && listing.lng != null ? (
            <View className="gap-3">
              <Heading level="h3">{t('listing.location')}</Heading>
              <ListingMapView
                lat={listing.lat}
                lng={listing.lng}
                exact={listing.showMap === true}
                dark={colorScheme === 'dark'}
                tint={colors.brand.primary}
              />
              {!listing.showMap ? (
                <Caption className="text-ink-secondary">{t('listing.locationApprox')}</Caption>
              ) : null}
            </View>
          ) : null}

          {/* Listed by */}
          {agent ? (
            <View className="gap-3">
              <Heading level="h3">{t('listing.listedBy')}</Heading>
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

          {/* Report — deliberately the lowest-emphasis action on the screen: a bordered
              ghost pill rather than a full Button, so it never competes with Call/Message.
              Sits above Similar Listings so it reads as "done with this listing". */}
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowReport(true)}
            className="h-10 flex-row items-center justify-center gap-1.5 self-center rounded-field border border-card-border px-4"
            style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
          >
            <Flag size={14} color={colors.ink.muted} strokeWidth={2} />
            <Caption className="text-ink-muted">{t('listing.reportListing')}</Caption>
          </Pressable>

          {/* Similar listings */}
          {similar.length > 0 ? (
            <View className="gap-3">
              <Heading level="h3">{t('listing.similarListings')}</Heading>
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
        <View className="flex-row items-center gap-2">
          <IconButton
            accessibilityLabel={t('listing.shareListing')}
            onPress={shareListing}
            className="bg-card-bg/90"
            icon={<Share2 size={19} color={colors.ink.DEFAULT} strokeWidth={2} />}
          />
          <IconButton
            accessibilityLabel={fav ? t('listing.removeFavorite') : t('listing.addFavorite')}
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

      {/* Floating contact bar. */}
      <View
        style={{ bottom: Math.max(insets.bottom, 16) }}
        className="absolute left-4 right-4 gap-3 rounded-2xl border border-card-border bg-card-bg p-4 shadow-sm"
      >
        {/* Making an offer is a managed-marketplace affordance — only high-value
            (anti-leakage gated) listings expose it. */}
        {gated ? (
          <Button
            label={t('listing.sendOffer')}
            variant="secondary"
            size="md"
            leftIcon={<Tag size={17} color={colors.brand.primary} strokeWidth={2} />}
            onPress={handleSendOffer}
          />
        ) : null}
        {gated ? (
          <View className="gap-2">
            <View className="flex-row items-center gap-1.5">
              <Lock size={13} color={colors.ink.muted} strokeWidth={2} />
              <Caption>{t('listing.managedNotice')}</Caption>
            </View>
            <TrustStrip
              items={[
                { icon: ShieldCheck, label: t('listing.trustManaged') },
                { icon: Headset, label: t('listing.trustAdvisors') },
                { icon: Compass, label: t('listing.trustGuided') },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/legal', params: { tab: 'terms' } })}
            >
              <Caption className="text-[11px] leading-[15px]">
                {t('listing.bypassDisclosure')}{' '}
                <Caption className="text-[11px] font-semibold text-brand-primary">
                  {t('listing.seeTerms')}
                </Caption>
                .
              </Caption>
            </Pressable>
            <View className="flex-row items-center gap-3">
              <IconButton
                accessibilityLabel={t('listing.whatsappGezaLink')}
                onPress={handleWhatsappGezaLink}
                className="bg-whatsapp/10 h-11 w-11 rounded-[12px]"
                icon={<MessageCircle size={20} color={colors.whatsapp} strokeWidth={2} />}
              />
              <Button
                label={t('listing.callGezaLink')}
                size="md"
                className="flex-1"
                loading={calling === 'call'}
                leftIcon={<Phone size={18} color={colors.white} strokeWidth={2} />}
                onPress={handleCallGezaLink}
              />
              <IconButton
                accessibilityLabel={t('listing.telegramGezaLink')}
                onPress={handleTelegramGezaLink}
                className="bg-telegram/10 h-11 w-11 rounded-[12px]"
                icon={<Send size={20} color={colors.telegram} strokeWidth={2} />}
              />
            </View>
          </View>
        ) : (
          <View className="gap-2">
            <View className="flex-row items-center gap-1.5">
              <BadgeCheck size={13} color={colors.ink.muted} strokeWidth={2} />
              <Caption>{t('listing.noCommissionNotice')}</Caption>
            </View>
            <View className="flex-row items-center gap-3">
              {waNumber ? (
                <IconButton
                  accessibilityLabel={t('listing.whatsapp')}
                  onPress={() =>
                    openUrl(`https://wa.me/${waNumber.replace(/\D/g, '')}`, linkErrorTitle, linkErrorBody)
                  }
                  className="bg-whatsapp/10 h-11 w-11 rounded-[12px]"
                  icon={<MessageCircle size={20} color={colors.whatsapp} strokeWidth={2} />}
                />
              ) : null}
              <Button
                label={t('listing.call')}
                size="md"
                className="flex-1"
                leftIcon={<Phone size={18} color={colors.white} strokeWidth={2} />}
                onPress={() => openUrl(`tel:${agent?.phone ?? ''}`, linkErrorTitle, linkErrorBody)}
              />
              {tgHandle ? (
                <IconButton
                  accessibilityLabel={t('listing.telegram')}
                  onPress={() => openTelegram(tgHandle, linkErrorTitle, linkErrorBody)}
                  className="bg-telegram/10 h-11 w-11 rounded-[12px]"
                  icon={<Send size={20} color={colors.telegram} strokeWidth={2} />}
                />
              ) : null}
            </View>
          </View>
        )}
      </View>

      {showOffer ? (
        <OfferSheet
          listingId={listing.id}
          listingPrice={listing.price}
          isRent={listing.priceUnit !== 'sale'}
          onClose={() => setShowOffer(false)}
          onSubmitted={(offerId) => {
            setShowOffer(false);
            router.push({ pathname: '/offers/[id]', params: { id: offerId } });
          }}
        />
      ) : null}

      {showReport ? (
        <ReportSheet listingId={listing.id} onClose={() => setShowReport(false)} />
      ) : null}
    </View>
  );
}
