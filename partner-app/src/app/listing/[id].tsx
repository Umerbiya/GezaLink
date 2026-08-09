import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertTriangle,
  Calendar,
  Clock,
  Pencil,
  Play,
  RefreshCw,
  Rocket,
  Settings2,
  Trash2,
  Users,
  type LucideIcon,
} from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, View } from 'react-native';

import { RenewalBanner } from '@/components/renewal-banner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { VideoPlayer } from '@/components/video-player';
import { formatDate, formatEtb } from '@/lib/format';
import { LISTING_STATUS_LABEL, listingStatusTone } from '@/lib/labels';
import { getRenewalState } from '@/lib/renewal';
import { useThemeColors } from '@/providers/theme-provider';
import { deleteBrokerListing, getBrokerListing, renewBrokerListing, setListingStatus } from '@/services/listings';
import { publicUrl } from '@/services/storage';
import { videoUrl } from '@/services/video-upload';
import type { BrokerListing } from '@/types';

export default function ListingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const [listing, setListing] = useState<BrokerListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusOpen, setStatusOpen] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [renewing, setRenewing] = useState(false);

  const load = useCallback(async () => {
    const res = await getBrokerListing(id);
    if (res.error) console.error("GET BROKER LISTING ERROR:", res.error);
    setListing(res.data ?? null);
    setLoading(false);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (loading) return <LoadingScreen />;
  if (!listing) {
    return (
      <Screen edges="none">
        <Header title="Listing" />
        <View className="flex-1 items-center justify-center p-4">
          <Body className="font-semibold">Listing not found</Body>
          <Caption className="text-center mt-2">Could not fetch the listing with ID: {id}</Caption>
        </View>
      </Screen>
    );
  }

  // `reserved` (accepted offer, pending lease) is locked from edits and from the
  // manual status toggles below — the only way back to `active` is the P1
  // fall-through flow, not a broker button.
  const editable = !['closed', 'rented', 'sold', 'unavailable', 'reserved'].includes(listing.status);
  const canChangeStatus = listing.status === 'active' || listing.status === 'temporarily_closed';
  const reactivatable = ['rented_outside_platform', 'sold_outside_platform', 'temporarily_closed'].includes(listing.status);
  const renewal = getRenewalState(listing);
  const canBoost = listing.status === 'active' && !listing.is_boosted && !listing.boost_pending;

  const changeStatus = async (status: string) => {
    setStatusOpen(false);
    const res = await setListingStatus(listing.id, status);
    if (res.error) Alert.alert('Could not update', res.error);
    else void load();
  };

  const renew = async () => {
    setRenewing(true);
    const res = await renewBrokerListing(listing.id);
    setRenewing(false);
    if (res.error) Alert.alert('Could not renew', res.error);
    else void load();
  };

  const confirmDelete = () => {
    Alert.alert(
      'Delete listing?',
      'This removes the listing from your account and the marketplace. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await deleteBrokerListing(listing.id);
            if (res.error) {
              Alert.alert(
                'Could not delete',
                /active_deal/.test(res.error)
                  ? 'This listing has a deal in progress and can’t be deleted. Contact your SubCity Admin.'
                  : res.error,
              );
            } else {
              router.back();
            }
          },
        },
      ],
    );
  };

  return (
    <Screen edges="none">
      <Header
        title="Listing"
        right={
          editable ? (
            <Pressable onPress={() => router.push({ pathname: '/listing/new', params: { id: listing.id } })} className="h-9 w-9 items-center justify-center rounded-full active:bg-brand-tint">
              <Pencil size={18} color={colors.ink.DEFAULT} strokeWidth={2} />
            </Pressable>
          ) : undefined
        }
      />
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        {/* Gallery — video first, then photos, one horizontal carousel. */}
        {listing.video?.status === 'ready' || listing.images.length ? (
          <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}>
            {listing.video?.status === 'ready' ? (
              videoPlaying ? (
                (() => {
                  const url = videoUrl(listing.video!.storage_url);
                  return url ? (
                    <View style={{ width: 380, height: 240 }}>
                      <VideoPlayer uri={url} />
                    </View>
                  ) : null;
                })()
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Play video"
                  onPress={() => setVideoPlaying(true)}
                  style={{ width: 380, height: 240 }}
                  className="items-center justify-center bg-black"
                >
                  <Play size={40} color="#fff" strokeWidth={2} />
                </Pressable>
              )
            ) : null}
            {listing.images.map((key) => {
              const url = publicUrl(key);
              return url ? <Image key={key} source={{ uri: url }} style={{ width: 380, height: 240 }} contentFit="cover" /> : null;
            })}
          </ScrollView>
        ) : (
          <View className="h-56 items-center justify-center bg-brand-tint">
            <Caption>No photos</Caption>
          </View>
        )}

        <View className="gap-4 p-5">
          <View className="gap-2">
            <View className="flex-row flex-wrap items-center gap-2">
              <Badge label={LISTING_STATUS_LABEL[listing.status] ?? listing.status} tone={listingStatusTone(listing.status)} />
              {listing.is_boosted ? (
                <Badge label="Boosted" tone="brand" icon={<Rocket size={11} color={colors.brand.dark} strokeWidth={2.4} />} />
              ) : listing.boost_pending ? (
                <Badge label="Boost pending approval" tone="warning" />
              ) : null}
              {listing.active_leads > 0 ? (
                <View className="flex-row items-center gap-1">
                  <Users size={13} color={colors.ink.muted} strokeWidth={2} />
                  <Caption>{listing.active_leads} active leads</Caption>
                </View>
              ) : null}
            </View>
            <Heading level="h2">{formatEtb(listing.price, listing.purpose === 'rent')}</Heading>
            <Body className="font-semibold">{listing.title}</Body>
            <Caption>
              {listing.subcity_name}
              {listing.woreda ? ` · Woreda ${listing.woreda}` : ''}
            </Caption>
          </View>

          {renewal.needsRenewal ? <RenewalBanner state={renewal} /> : null}

          {listing.status === 'closed' ? (
            <Card className="flex-row gap-2 bg-danger-bg">
              <AlertTriangle size={18} color={colors.danger} strokeWidth={2} />
              <Caption className="flex-1 text-danger">
                Suspended by Admin. You cannot re-activate this listing — contact your SubCity Admin.
              </Caption>
            </Card>
          ) : null}

          {listing.status === 'rejected' && listing.rejection_reason ? (
            <Card className="gap-1 bg-danger-bg">
              <Caption className="font-semibold text-danger">Rejection reason</Caption>
              <Body className="text-danger">{listing.rejection_reason}</Body>
            </Card>
          ) : null}

          {/* Specs */}
          <Card className="flex-row justify-around">
            <Spec label="Beds" value={listing.bedrooms ?? 0} />
            <Spec label="Baths" value={listing.bathrooms ?? 0} />
            {listing.kitchens != null ? <Spec label="Kitchens" value={listing.kitchens} /> : null}
            <Spec label="m²" value={listing.area_sqm ?? '—'} />
            <Spec label="Floor" value={listing.floor_count ?? 0} />
          </Card>

          {listing.description ? (
            <View className="gap-1">
              <Caption className="font-semibold uppercase tracking-wider text-ink-muted">Description</Caption>
              <Body muted className="leading-6">
                {listing.description}
              </Body>
            </View>
          ) : null}

          {/* Activity */}
          <View className="gap-2">
            <Caption className="font-semibold uppercase tracking-wider text-ink-muted">Activity</Caption>
            <Card className="px-4 py-0">
              <ActivityRow icon={Calendar} text={`Listed on ${formatDate(listing.created_at)}`} />
              {listing.activated_at ? (
                <ActivityRow icon={Calendar} text={`Live since ${formatDate(listing.activated_at)}`} />
              ) : null}
              {listing.last_renewed_at ? (
                <ActivityRow icon={RefreshCw} text={`Last renewed ${formatDate(listing.last_renewed_at)}`} />
              ) : null}
              {listing.is_boosted && listing.boost_expires_at ? (
                <ActivityRow icon={Rocket} text={`Boost active until ${formatDate(listing.boost_expires_at)}`} />
              ) : null}
              {listing.expires_at ? (
                <ActivityRow icon={Clock} text={`Public listing expires ${formatDate(listing.expires_at)}`} />
              ) : null}
            </Card>
          </View>

          {/* Actions */}
          {canChangeStatus ? (
            <Button label="Change Status" variant="secondary" leftIcon={<Settings2 size={18} color={colors.brand.dark} strokeWidth={2} />} onPress={() => setStatusOpen(true)} />
          ) : null}
          {reactivatable ? (
            <Button label="Reactivate Listing" leftIcon={<RefreshCw size={18} color={colors.white} strokeWidth={2} />} onPress={() => changeStatus('reactivate')} />
          ) : null}
          {renewal.needsRenewal ? (
            <Button
              label="Renew Listing"
              variant="secondary"
              loading={renewing}
              leftIcon={<RefreshCw size={18} color={colors.brand.dark} strokeWidth={2} />}
              onPress={renew}
            />
          ) : null}
          {canBoost ? (
            <Button
              label="Boost Listing"
              variant="secondary"
              leftIcon={<Rocket size={18} color={colors.brand.dark} strokeWidth={2} />}
              onPress={() => router.push({ pathname: '/listing/boost', params: { listingId: listing.id, title: listing.title } })}
            />
          ) : null}

          {listing.status !== 'closed' ? (
            <Pressable
              accessibilityRole="button"
              onPress={confirmDelete}
              className="mt-2 flex-row items-center justify-center gap-2 rounded-field border border-danger/30 bg-danger-bg py-3.5 active:opacity-80"
            >
              <Trash2 size={18} color={colors.danger} strokeWidth={2} />
              <Body className="font-semibold text-danger">Delete Listing</Body>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>

      {/* Change status sheet */}
      <Modal visible={statusOpen} transparent animationType="slide" onRequestClose={() => setStatusOpen(false)}>
        <Pressable className="flex-1 justify-end bg-black/40" onPress={() => setStatusOpen(false)}>
          <View className="gap-2 rounded-t-card bg-neutral-bg p-4 pb-8">
            <View className="items-center pb-1">
              <View className="h-1 w-10 rounded-full bg-card-border" />
            </View>
            <Heading level="h3" className="px-1 pb-1">
              Change Status
            </Heading>
            <StatusOption label="Rented Outside Platform" hint="Removed from marketplace · no commission tracked" onPress={() => changeStatus('rented_outside_platform')} />
            <StatusOption label="Sold Outside Platform" hint="Removed from marketplace · no commission tracked" onPress={() => changeStatus('sold_outside_platform')} />
            <StatusOption label="Temporarily Closed" hint="Hidden from marketplace · reactivate later" onPress={() => changeStatus('temporarily_closed')} />
            <Button label="Cancel" variant="ghost" onPress={() => setStatusOpen(false)} />
          </View>
        </Pressable>
      </Modal>
    </Screen>
  );
}

function Spec({ label, value }: { label: string; value: number | string }) {
  return (
    <View className="items-center gap-0.5">
      <Heading level="h3">{value}</Heading>
      <Caption>{label}</Caption>
    </View>
  );
}

function ActivityRow({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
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

function StatusOption({ label, hint, onPress }: { label: string; hint: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} className="rounded-field border border-card-border bg-card-bg p-3.5 active:bg-brand-tint">
      <Body className="font-semibold">{label}</Body>
      <Caption className="mt-0.5">{hint}</Caption>
    </Pressable>
  );
}
