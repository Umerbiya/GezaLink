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
  Tag,
  Zap,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { trackEvent } from '@/lib/telemetry';
import { PropertyCard } from '@/components/property-card';
import { Collapsible } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { ListingGallery } from '@/components/listing-gallery';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { formatPrice, formatPriceCompact } from '@/lib/format';
import { useFavorites } from '@/providers/favorites-provider';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { createContactAttempt } from '@/services/contact';
import { fetchSupabaseListingById } from '@/services/supabase/listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';
import type { Property } from '@/types/property';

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
  const colors = useThemeColors();
  const { t } = useTranslation();
  const [calling, setCalling] = useState<'call' | 'whatsapp' | 'telegram' | null>(null);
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

  const reportListing = () => {
    Alert.alert(t('listing.reportTitle'), t('listing.reportBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('listing.reportConfirm'),
        style: 'destructive',
        onPress: () => Alert.alert(t('listing.reportThanksTitle'), t('listing.reportThanksBody')),
      },
    ]);
  };

  return (
    <View className="flex-1 bg-neutral-bg">
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: 180 }}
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
            <Text className="text-[22px] font-bold tracking-tight text-ink">
              {formatPriceCompact(listing.price, listing.priceUnit)}
            </Text>
            <Body className="text-[16px] font-semibold leading-[22px]">{listing.title}</Body>
            <View className="flex-row items-center gap-1.5">
              <MapPin size={14} color={colors.ink.muted} strokeWidth={2} />
              <Text className="text-[12px] font-medium tracking-wide text-ink-muted">
                {listing.subcity}, {listing.city}
              </Text>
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
            <Stat icon={Maximize} value={`${listing.areaSqm}`} label={t('listing.areaUnit')} />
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

          {/* Report */}
          <Pressable
            accessibilityRole="button"
            onPress={reportListing}
            className="flex-row items-center justify-center gap-1.5 py-1"
          >
            <Flag size={14} color={colors.ink.muted} strokeWidth={2} />
            <Caption className="text-ink-muted">{t('listing.reportListing')}</Caption>
          </Pressable>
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
        className="absolute left-4 right-4 rounded-2xl border border-card-border bg-card-bg p-4 shadow-sm"
      >
        {gated ? (
          <View className="gap-2">
            <View className="flex-row items-center gap-1.5">
              <Lock size={13} color={colors.ink.muted} strokeWidth={2} />
              <Caption>{t('listing.managedNotice')}</Caption>
            </View>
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
                className="bg-[#25D366]/10 h-11 w-11 rounded-[12px]"
                icon={<MessageCircle size={20} color="#25D366" strokeWidth={2} />}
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
                className="bg-[#0088cc]/10 h-11 w-11 rounded-[12px]"
                icon={<Send size={20} color="#0088cc" strokeWidth={2} />}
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
                  className="bg-[#25D366]/10 h-11 w-11 rounded-[12px]"
                  icon={<MessageCircle size={20} color="#25D366" strokeWidth={2} />}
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
                  className="bg-[#0088cc]/10 h-11 w-11 rounded-[12px]"
                  icon={<Send size={20} color="#0088cc" strokeWidth={2} />}
                />
              ) : null}
            </View>
          </View>
        )}
      </View>
    </View>
  );
}
