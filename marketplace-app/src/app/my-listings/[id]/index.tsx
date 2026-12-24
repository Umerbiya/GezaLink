import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { AlertTriangle, CheckCircle2, CircleAlert, Eye } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActionButton } from '@/components/lister/listing-card';
import { RejectionNote } from '@/components/lister/review-step';
import { ListingAnalyticsCard } from '@/components/lister/listing-analytics';
import { ListingStatusChip } from '@/components/lister/status-chip';
import { Button } from '@/components/ui/button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { useListingActions } from '@/hooks/use-listing-actions';
import { checkMessage, type CheckRow } from '@/lib/check-messages';
import { formatAmount } from '@/lib/format';
import { listingErrorMessage } from '@/lib/listing-errors';
import { boostOffered } from '@/lib/app-flags';
import { actionsFor, daysLeft, isPubliclyViewable } from '@/lib/listing-status';
import { resolveMediaUrl } from '@/lib/media-url';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { useFlags } from '@/providers/remote-config-provider';
import {
  fetchMyListing,
  fetchRecordedChecks,
  listListingMedia,
  type CheckReport,
  type ListingDetail,
  type ListingMedia,
} from '@/services/api/my-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-start justify-between gap-4 py-2">
      <Caption>{label}</Caption>
      <Body className="flex-1 text-right text-[14px] font-medium">{value}</Body>
    </View>
  );
}

/** One listing of the lister's: its status, what a moderator said, what the last automated checks found, and the actions it allows. */
export default function MyListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const isOn = useFlags();
  const [listing, setListing] = useState<ListingDetail | null>(null);
  const [media, setMedia] = useState<ListingMedia[]>([]);
  const [checks, setChecks] = useState<CheckReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      const [d, m, c] = await Promise.all([fetchMyListing(id), listListingMedia(id), fetchRecordedChecks(id).catch(() => null)]);
      setListing(d);
      setMedia(m);
      setChecks(c);
      setError(undefined);
    } catch (err) {
      setError(listingErrorMessage(err, t));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const { act } = useListingActions((result) => {
    // A deleted listing has nothing left to show.
    if (result?.status === 'archived') router.back();
    else void load();
  });

  if (loading || !listing) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
        <ScreenHeader title={t('lister.detail.title')} onBack={() => router.back()} />
        <View className="flex-1 items-center justify-center px-8">
          {loading ? <ActivityIndicator color={colors.brand.primary} /> : <Body className="text-center">{error ?? t('lister.detail.notFound')}</Body>}
        </View>
      </SafeAreaView>
    );
  }

  const cover = media.find((m) => m.media_type === 'image' && m.is_primary) ?? media.find((m) => m.media_type === 'image');
  const coverUrl = cover ? resolveMediaUrl(cover.storage_url) : null;
  const photoCount = media.filter((m) => m.media_type === 'image').length;
  const price = `${formatAmount(listing.price)} ETB`;
  const ref = { id: listing.id, title: listing.title, status: listing.status, purpose: listing.purpose };
  const actions = actionsFor(listing.status, listing.purpose, boostOffered(isOn));
  const left = daysLeft(listing.expires_at);
  const missingLabel = (field: string) => {
    const key = `wizard.review.missing.${field}` as MessageKey;
    const label = t(key);
    return label === key ? field : label;
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('lister.detail.title')} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: Math.max(insets.bottom, 20) + 24 }} showsVerticalScrollIndicator={false}>
        {coverUrl ? <Image source={{ uri: coverUrl }} style={{ width: '100%', height: 200, borderRadius: 16 }} contentFit="cover" alt="" /> : null}

        <View className="gap-2">
          <Body className="text-[18px] font-bold">{listing.title || t('lister.untitled')}</Body>
          <Caption selectable className="text-ink-muted">{t('listing.reference', { reference: listing.reference_number })}</Caption>
          <ListingStatusChip status={listing.status} />
        </View>

        {listing.status === 'rejected' ? <RejectionNote stored={listing.rejection_reason} /> : null}

        {listing.pending_revision ? (
          <View className="gap-1 rounded-card border border-gold bg-gold-bg p-4">
            <Body className="font-semibold">{t('lister.detail.revisionTitle')}</Body>
            <Caption>{t('lister.detail.revisionBody')}</Caption>
          </View>
        ) : null}

        <View className="rounded-card border border-card-border bg-card-bg px-4 py-2">
          <Fact label={t('lister.detail.price')} value={listing.purpose === 'rent' ? t('lister.detail.perMonth', { price }) : price} />
          <Fact label={t('lister.detail.photoCount')} value={String(photoCount)} />
          {listing.available_from ? <Fact label={t('lister.detail.availableFrom')} value={listing.available_from} /> : null}
          {left !== null && (listing.status === 'active' || listing.status === 'paused') ? (
            <Fact label={t('lister.detail.endsAt')} value={left < 0 ? t('lister.ended') : left === 0 ? t('lister.endsToday') : t('lister.endsOn', { count: left })} />
          ) : null}
        </View>

        {isPubliclyViewable(listing.status) || listing.status === 'rented' || listing.status === 'sold' || listing.status === 'expired' ? (
          <ListingAnalyticsCard listingId={listing.id} onSeePlans={() => void Linking.openURL(`${appConfig.supportWebsite}/pricing`).catch(() => {})} />
        ) : null}

        <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
          <Body className="font-semibold">{t('lister.detail.checks')}</Body>
          {checks && checks.results.length > 0 ? (
            checks.results.map((r) => {
              const row = r as CheckRow;
              const { key, params } = checkMessage(row, missingLabel);
              const text = t(key, params);
              const Icon = r.status === 'pass' ? CheckCircle2 : r.status === 'warn' ? AlertTriangle : CircleAlert;
              const color = r.status === 'pass' ? colors.brand.primary : r.status === 'warn' ? colors.gold : colors.danger;
              return (
                <View key={r.check} className="flex-row gap-3">
                  <Icon size={18} color={color} strokeWidth={2} />
                  <View className="flex-1">
                    <Body className="text-[14px] font-medium">{t(`wizard.review.check.${r.check}` as MessageKey)}</Body>
                    <Caption>{text === key ? t(`wizard.review.status.${r.status}` as MessageKey) : text}</Caption>
                  </View>
                </View>
              );
            })
          ) : (
            <Caption>{t('lister.detail.noChecks')}</Caption>
          )}
        </View>

        {actions.length > 0 ? (
          <View className="flex-row flex-wrap">
            {actions.map((a) => (
              <ActionButton key={a} action={a} onPress={() => act(ref, a)} />
            ))}
          </View>
        ) : null}

        {isPubliclyViewable(listing.status) ? (
          <Button
            label={t('lister.detail.viewPublic')}
            variant="secondary"
            leftIcon={<Eye size={17} color={colors.brand.dark} strokeWidth={2.2} />}
            onPress={() => router.push({ pathname: '/listing/[id]', params: { id: listing.id } })}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
