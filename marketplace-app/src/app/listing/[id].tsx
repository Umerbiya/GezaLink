import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowUpDown,
  Bath,
  BedDouble,
  Building,
  Building2,
  CalendarDays,
  MessageSquare,
  Camera,
  Car,
  Check,
  Clock,
  CookingPot,
  DoorOpen,
  Droplet,
  Dumbbell,
  Flag,
  Flame,
  GraduationCap,
  HardHat,
  Heart,
  Home,
  Hospital,
  Layers,
  MapPin,
  Maximize,
  MessageCircle,
  Navigation,
  Percent,
  Phone,
  Send,
  Copy,
  Share2,
  ShieldCheck,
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
import { ContactSheet, type ContactSheetAction } from '@/components/contact-sheet';
import { ErrorView } from '@/components/errors/error-view';
import { ListingMapView } from '@/components/listing-map-view';
import { OfferComposerSheet } from '@/components/offers/offer-composer-sheet';
import { ViewingRequestSheet } from '@/components/viewings/viewing-request-sheet';
import { ListerCard } from '@/components/lister/lister-card';
import { ReportSheet } from '@/components/report-sheet';
import { PropertyCard } from '@/components/property-card';
import { Collapsible } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { ListingGallery } from '@/components/listing-gallery';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import type { MessageKey } from '@/i18n/messages';
import { buildTelUrl, buildTelegramUrl, buildWhatsappUrl, formatPhone, phoneDigits } from '@/lib/contact';
import { chatErrorMessage } from '@/lib/chat-errors';
import { daysAgoAddis } from '@/lib/date';
import { formatFloor, formatPrice, formatPriceCompact } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useFavorites } from '@/providers/favorites-provider';
import { useListings } from '@/providers/listings-provider';
import { TrustBadges } from '@/components/badges/TrustBadges';
import { useTranslation } from '@/providers/locale-provider';
import { useFlag } from '@/providers/remote-config-provider';
import { discountPercent, isDiscountActive } from '@/services/listings';
import { fetchListingContactChannels, revealPhone, type ContactChannel, type RevealedPhone } from '@/services/api/contact-repo';
import { openConversation } from '@/services/api/conversations-repo';
import { trackView } from '@/lib/listing-events';
import { fetchSupabaseListingById } from '@/services/api/listings-repo';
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
  const offersOn = useFlag('v2_offers');
  const [showOffer, setShowOffer] = useState(false);
  const viewingsOn = useFlag('v2_viewings');
  const revealOn = useFlag('v2_phone_reveal');
  const messagingOn = useFlag('v2_messaging');
  const [opening, setOpening] = useState(false);
  const [showViewing, setShowViewing] = useState(false);
  const [showContact, setShowContact] = useState(false);
  const [revealed, setRevealed] = useState<RevealedPhone | null>(null);
  const [revealing, setRevealing] = useState(false);
  // Which channels the lister offers (names only). `null` until known or if the read failed: the button stays and the reveal decides.
  const [offered, setOffered] = useState<ContactChannel[] | null>(null);
  const [showReport, setShowReport] = useState(false);
  const linkErrorTitle = t('about.linkError');

  const providerListing = typeof id === 'string' ? getById(id) : undefined;
  // Fallback: when a listing isn't in the in-memory feed (e.g. opened from
  // "My Listings" right after publishing, before the feed refreshes), fetch it
  // directly by id so the detail still renders.
  const [remoteListing, setRemoteListing] = useState<Property | null>(null);
  const [remoteDone, setRemoteDone] = useState(false);
  const listing = providerListing ?? remoteListing ?? undefined;
  const viewedId = listing?.id;

  useEffect(() => {
    if (viewedId) {
      trackEvent({ name: 'listing_viewed', listingId: viewedId });
      trackView(viewedId); // the lister's analytics (S5.4)
    }
  }, [viewedId]);

  // Which contact channels the lister offers (names only, for a signed-in member); a guest sees the button and is asked to sign in; a failure leaves the button and lets the reveal decide.
  useEffect(() => {
    if (!viewedId || !revealOn || !user) return;
    let active = true;
    fetchListingContactChannels(viewedId)
      .then((c) => active && setOffered(c))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [viewedId, revealOn, user]);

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
    return <ErrorView kind="not-found" variant="full" />;
  }

  const images = listing.images?.length ? listing.images : [listing.coverImage];
  // Freshness label — driven by the renewal clock (last_renewed_at), never the
  // listing's original creation date, which is intentionally not exposed to tenants.
  const listedDays = daysAgoAddis(listing.lastRenewedAt);
  const listedLabel =
    listedDays === 0
      ? t('listing.listedToday')
      : listedDays === 1
        ? t('listing.listedYesterday')
        : t('listing.listedDaysAgo', { days: listedDays });
  const fav = isFavorite(listing.id);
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

  // S5.2: an offer is open to every listing that is `active`; one that is already under offer takes none (the lister can still be messaged).
  const underOffer = listing.listingBadges?.includes('under_offer') === true;
  const handleSendOffer = () => {
    if (!user) {
      Alert.alert(t('offer.composer.signIn'), t('offerError.unauthenticated'));
      return;
    }
    setShowOffer(true);
  };

  // S5.3: a viewing may be asked of any listing that is on the marketplace (`active` or under offer).
  const handleRequestViewing = () => {
    if (!user) {
      Alert.alert(t('viewing.composer.signIn'), t('viewingError.unauthenticated'));
      return;
    }
    setShowViewing(true);
  };

  // "Message" (S5.6, spec `engagement.md` §1): opens the person's one thread with the lister (the same thread every time) and goes to it. A
  // member whose phone is not verified is sent to verify it first; the lister of the listing is told it is their own.
  const handleMessage = async () => {
    if (!user) {
      Alert.alert(t('inbox.cta.signIn'), t('inbox.cta.signInBody'));
      return;
    }
    setOpening(true);
    try {
      const { conversation_id } = await openConversation(listing.id);
      router.push({ pathname: '/inbox/[id]', params: { id: conversation_id } });
    } catch (err) {
      const code = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message).trim() : '';
      if (code === 'phone_not_verified') {
        Alert.alert(t('contact.verifyTitle'), t('contact.verifyBody'), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('contact.verifyCta'), onPress: () => router.push('/verify-phone') },
        ]);
      } else {
        Alert.alert(t('inbox.cta.message'), code === 'forbidden' ? t('inbox.cta.own') : chatErrorMessage(err, t));
      }
    } finally {
      setOpening(false);
    }
  };

  // "Show phone" (S5.4, spec `engagement.md` §4): the lister's number is in no listing the app loads. It comes from `revealPhone` only, for a
  // signed-in member with a verified phone, and the sheet then offers Call, WhatsApp (a message naming the listing, in English and Amharic)
  // and Copy. Each reveal is logged and limited per day by the server.
  const handleShowPhone = async () => {
    if (!user) {
      Alert.alert(t('contact.signIn'), t('contact.signInBody'));
      return;
    }
    if (revealed) {
      setShowContact(true);
      return;
    }
    setRevealing(true);
    try {
      setRevealed(await revealPhone(listing.id));
      setShowContact(true);
    } catch (err) {
      const code = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message).trim() : '';
      if (code === 'phone_not_verified') {
        Alert.alert(t('contact.verifyTitle'), t('contact.verifyBody'), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('contact.verifyCta'), onPress: () => router.push('/verify-phone') },
        ]);
      } else {
        Alert.alert(t('contact.show'), chatErrorMessage(err, t));
      }
    } finally {
      setRevealing(false);
    }
  };

  // Only the channels the lister switched on. The reveal's own answer is the authority; the number is shown only when a number came back.
  const contactActions: ContactSheetAction[] = [];
  if (revealed) {
    const has = (c: ContactChannel) => revealed.channels.includes(c);
    const phone = revealed.phone;
    // A tap on a channel the reveal did not log itself: logged, free, and a failure must not stop the other app from opening.
    const logChannel = (c: ContactChannel) => {
      if (c !== revealed.channel) void revealPhone(listing.id, c).catch(() => {});
    };
    if (phone && has('phone')) {
      contactActions.push({
        key: 'call',
        icon: Phone,
        label: t('contact.call', { phone: formatPhone(phone) }),
        hint: t('contact.callHint'),
        onPress: () => {
          const tel = buildTelUrl(phone);
          if (!tel) return;
          logChannel('phone');
          openUrl(tel, linkErrorTitle, t('contact.linkError', { phone: formatPhone(phone) }));
        },
      });
    }
    if (phone && has('whatsapp')) {
      contactActions.push({
        key: 'whatsapp',
        icon: MessageCircle,
        label: t('contact.whatsapp'),
        hint: t('contact.whatsappHint'),
        tone: colors.whatsapp,
        toneBg: `${colors.whatsapp}1A`,
        onPress: () => {
          const wa = buildWhatsappUrl(phone, listing.title);
          if (!wa) return;
          logChannel('whatsapp');
          openUrl(wa, linkErrorTitle, t('contact.linkError', { phone: formatPhone(phone) }));
        },
      });
    }
    const username = revealed.telegram_username;
    if (username && has('telegram')) {
      contactActions.push({
        key: 'telegram',
        icon: Send,
        label: t('contact.telegram'),
        hint: t('contact.telegramHint'),
        onPress: () => {
          const tg = buildTelegramUrl(username);
          if (!tg) return;
          logChannel('telegram');
          openUrl(tg, linkErrorTitle, t('contact.linkError', { phone: `@${username}` }));
        },
      });
    }
    if (phone) {
      contactActions.push({
        key: 'copy',
        icon: Copy,
        label: t('contact.copy'),
        hint: t('contact.copyHint'),
        onPress: () => {
          void Share.share({ message: `+${phoneDigits(phone) ?? phone}` }).catch(() => {});
        },
      });
    }
  }

  return (
    <View className="flex-1 bg-neutral-bg">
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: 132 + insets.bottom }}
      >
        {/* Gallery header */}
        <ListingGallery images={images} video={listing.video} height={GALLERY_HEIGHT} />

        <View className="gap-5 p-5">
          {/* Badges + price */}
          <View className="gap-3">
            <View className="flex-row flex-wrap gap-2">
              <Badge tone="neutral" label={listing.type} />
              {isDiscountActive(listing) && discountPercent(listing) != null ? (
                <Badge
                  tone="danger"
                  label={`-${discountPercent(listing)}%`}
                  icon={<Percent size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
              {listing.boosted ? (
                <Badge
                  tone="gold"
                  label={t('listing.boosted')}
                  icon={<Zap size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
              {/* D17: the lister's document badges, in the trust colour; derived by the database, never stored. */}
              <TrustBadges badges={listing.trustBadges} card />
              {listing.listingBadges?.includes('price_reduced') ? <Badge tone="gold" label={t('listing.priceReduced')} /> : null}
              {listing.isNegotiable ? (
                <Badge
                  tone="gold"
                  label={t('listing.openToOffers')}
                  icon={<Tag size={12} color={colors.white} strokeWidth={2.5} />}
                />
              ) : null}
            </View>
            {isDiscountActive(listing) ? (
              <View className="flex-row flex-wrap items-baseline gap-2">
                <Body className="font-medium text-ink-muted line-through">
                  {formatPriceCompact(listing.price, listing.priceUnit)}
                </Body>
                <Heading level="h2" className="text-danger">
                  {formatPriceCompact(listing.discountPrice as number, listing.priceUnit)}
                </Heading>
              </View>
            ) : (
              <Heading level="h2">{formatPriceCompact(listing.price, listing.priceUnit)}</Heading>
            )}
            <Body className="text-[16px] font-semibold">{listing.title}</Body>
            <View className="flex-row items-center gap-1.5">
              <MapPin size={14} color={colors.ink.muted} strokeWidth={2} />
              <Caption className="font-medium tracking-wide">
                {listing.subcity}, {listing.city}
              </Caption>
            </View>
            <View className="flex-row items-center gap-1.5">
              <Clock size={14} color={colors.ink.muted} strokeWidth={2} />
              <Caption className="font-medium tracking-wide">{listedLabel}</Caption>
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

          {/* S6.4: the lister's card (S6.3 on the web): name, kind, badges, member since. */}
          <ListerCard listingId={listing.id} />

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

      {/* Sticky footer — a docked action bar (not a floating card). With the offers release on (`v2_offers`, S5.2) the primary action is
          "Make an offer" and the direct-contact channels, where the lister exposes them, are the secondary one. */}
      <View
        style={{ paddingBottom: Math.max(insets.bottom, 12) }}
        className="absolute inset-x-0 bottom-0 border-t border-card-border bg-neutral-bg px-5 pt-3"
      >
        {offersOn && underOffer ? <Caption className="mb-2 text-center text-ink-muted">{t('offer.composer.underOffer')}</Caption> : null}
        <View className="gap-2">
          {offersOn ? (
            <Button
              label={t('offer.composer.cta')}
              variant="primary"
              size="lg"
              fullWidth
              disabled={underOffer}
              leftIcon={<Tag size={18} color={colors.white} strokeWidth={2} />}
              onPress={handleSendOffer}
            />
          ) : null}
          {viewingsOn || messagingOn ? (
            <View className="flex-row gap-2">
              {messagingOn ? (
                <View className="flex-1">
                  <Button
                    label={t('inbox.cta.message')}
                    variant={offersOn ? 'secondary' : 'primary'}
                    size="lg"
                    fullWidth
                    loading={opening}
                    leftIcon={<MessageSquare size={18} color={offersOn ? colors.brand.primary : colors.white} strokeWidth={2} />}
                    onPress={() => void handleMessage()}
                  />
                </View>
              ) : null}
              {viewingsOn ? (
                <View className="flex-1">
                  <Button
                    label={t('viewing.composer.cta')}
                    variant="secondary"
                    size="lg"
                    fullWidth
                    leftIcon={<CalendarDays size={18} color={colors.brand.primary} strokeWidth={2} />}
                    onPress={handleRequestViewing}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
          {revealOn && !(offered && offered.length === 0) ? (
          <Button
            label={
              revealing
                ? t('contact.revealing')
                : offered && !offered.includes('phone') && !offered.includes('whatsapp')
                  ? user ? t('contact.showContact') : t('contact.signInContact')
                  : user ? t('contact.show') : t('contact.signIn')
            }
            variant={offersOn ? 'secondary' : 'primary'}
            size="lg"
            fullWidth
            disabled={revealing}
            leftIcon={<Phone size={18} color={offersOn ? colors.brand.primary : colors.white} strokeWidth={2} />}
            onPress={() => void handleShowPhone()}
          />
          ) : null}
        </View>
      </View>

      {offersOn && showOffer ? (
        <OfferComposerSheet
          listingId={listing.id}
          price={listing.price}
          isRent={listing.priceUnit !== 'sale'}
          onClose={() => setShowOffer(false)}
          onSubmitted={(offerId) => {
            setShowOffer(false);
            router.push({ pathname: '/offers/[id]', params: { id: offerId } });
          }}
        />
      ) : null}

      {viewingsOn && showViewing ? (
        <ViewingRequestSheet
          listingId={listing.id}
          onClose={() => setShowViewing(false)}
          onSubmitted={(viewingId) => {
            setShowViewing(false);
            router.push({ pathname: '/viewings/[id]', params: { id: viewingId } });
          }}
        />
      ) : null}

      {showContact && revealed ? (
        <ContactSheet
          title={t('contact.sheetTitle')}
          subtitle={revealed.reveals_left <= 5 ? `${t('contact.sheetSubtitle')} ${revealed.reveals_left > 0 ? t('contact.left', { count: revealed.reveals_left }) : t('contact.leftNone')}` : t('contact.sheetSubtitle')}
          actions={contactActions}
          onClose={() => setShowContact(false)}
        />
      ) : null}

      {showReport ? (
        <ReportSheet listingId={listing.id} onClose={() => setShowReport(false)} />
      ) : null}
    </View>
  );
}
