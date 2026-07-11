import { Image } from 'expo-image';
import { ChevronRight, ImageOff, Users } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Body, Caption } from '@/components/ui/typography';
import { formatEtb } from '@/lib/format';
import { LISTING_STATUS_LABEL, listingStatusTone } from '@/lib/labels';
import { useThemeColors } from '@/providers/theme-provider';
import { publicUrl } from '@/services/storage';
import type { BrokerListing } from '@/types';

export function ListingCard({ listing, onPress }: { listing: BrokerListing; onPress: () => void }) {
  const colors = useThemeColors();
  const url = publicUrl(listing.cover_url);
  const perMonth = listing.purpose === 'rent';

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
      </View>
      <View className="justify-center">
        <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />
      </View>
    </Card>
  );
}
