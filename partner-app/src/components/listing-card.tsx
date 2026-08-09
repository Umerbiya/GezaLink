import { Image } from 'expo-image';
import { ChevronRight, ImageOff, RefreshCw, Rocket, Users } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatEtb } from '@/lib/format';
import { LISTING_STATUS_LABEL, listingStatusTone } from '@/lib/labels';
import { getRenewalState } from '@/lib/renewal';
import { useThemeColors } from '@/providers/theme-provider';
import { publicUrl } from '@/services/storage';
import type { BrokerListing } from '@/types';

export function ListingCard({
  listing,
  onPress,
  onRenew,
  renewing,
}: {
  listing: BrokerListing;
  onPress: () => void;
  /** Renew directly from the list, without opening the detail page. */
  onRenew?: (id: string) => void;
  renewing?: boolean;
}) {
  const colors = useThemeColors();
  const url = publicUrl(listing.cover_url);
  const perMonth = listing.purpose === 'rent';
  const renewal = getRenewalState(listing);

  const sub =
    listing.status === 'pending_verification'
      ? 'Awaiting SubCity Admin review'
      : listing.status === 'rejected'
        ? 'Tap to see reason'
        : listing.status === 'closed'
          ? 'Contact your SubCity Admin'
          : listing.active_leads > 0
            ? `${listing.active_leads} active lead${listing.active_leads === 1 ? '' : 's'}`
            : null;

  const renewalText =
    renewal.daysLeft == null
      ? null
      : renewal.level === 'danger'
        ? renewal.daysLeft > 0
          ? `Demoted · removed in ${renewal.daysLeft}d`
          : 'Demoted · about to be removed'
        : renewal.daysLeft === 0
          ? 'Renew today'
          : `Renews in ${renewal.daysLeft}d`;

  return (
    <Card className="flex-row gap-3 p-3" onPress={onPress}>
      {url ? (
        <Image source={{ uri: url }} style={{ width: 76, height: 76, borderRadius: 12 }} contentFit="cover" />
      ) : (
        <View className="h-[76px] w-[76px] items-center justify-center rounded-[12px] bg-brand-tint">
          <ImageOff size={22} color={colors.brand.primary} strokeWidth={2} />
        </View>
      )}
      <View className="flex-1 justify-center gap-1">
        <Body className="font-semibold" numberOfLines={1}>
          {listing.title}
        </Body>
        <Caption className="font-medium text-ink-secondary">
          {formatEtb(listing.price, perMonth)}
        </Caption>
        <View className="mt-0.5 flex-row items-center gap-2">
          <Badge label={LISTING_STATUS_LABEL[listing.status] ?? listing.status} tone={listingStatusTone(listing.status)} />
          {listing.is_boosted ? <Rocket size={13} color={colors.brand.primary} strokeWidth={2.2} /> : null}
          {sub ? (
            <View className="flex-1 flex-row items-center gap-1">
              {listing.active_leads > 0 && listing.status === 'active' ? (
                <Users size={11} color={colors.ink.muted} strokeWidth={2} />
              ) : null}
              <Caption numberOfLines={1} className="flex-1">
                {sub}
              </Caption>
            </View>
          ) : null}
        </View>
        {renewalText ? (
          <View className="mt-0.5 flex-row items-center gap-2">
            <Caption className={cn('font-medium', renewal.level === 'danger' ? 'text-danger' : renewal.level === 'warn' ? 'text-warning' : 'text-ink-muted')}>
              {renewalText}
            </Caption>
            {onRenew ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Renew listing"
                disabled={renewing}
                onPress={() => onRenew(listing.id)}
                className="flex-row items-center gap-1 rounded-pill bg-brand-tint px-2 py-1 active:opacity-70"
              >
                {renewing ? (
                  <ActivityIndicator size="small" color={colors.brand.primary} />
                ) : (
                  <RefreshCw size={11} color={colors.brand.primary} strokeWidth={2.4} />
                )}
                <Caption className="font-semibold text-brand-dark">Renew</Caption>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
      <View className="justify-center">
        <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />
      </View>
    </Card>
  );
}
