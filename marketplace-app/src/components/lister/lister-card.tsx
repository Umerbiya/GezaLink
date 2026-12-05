import { BadgeCheck, Building2, User } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, View } from 'react-native';

import { StatusBadges, TrustBadges } from '@/components/badges/TrustBadges';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { useTranslation } from '@/providers/locale-provider';
import { fetchListingLister, type ListingLister } from '@/services/api/lister-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * "Listed by" (S6.4, S6.3's web card): an agency's business name or an individual's first name and initial, their badges and the year they
 * joined. Never a phone or an email (the number is the Show-phone sheet's). The card is drawn only when the server has a public page for the
 * lister; a failed read draws nothing rather than an error, because the listing is complete without it.
 */
export function ListerCard({ listingId }: { listingId: string }) {
  const colors = useThemeColors();
  const { t, locale } = useTranslation();
  // Keyed by the listing, so a card read for another listing is never drawn under this one.
  const [read, setRead] = useState<{ listingId: string; lister: ListingLister | null } | null>(null);

  useEffect(() => {
    let live = true;
    fetchListingLister(listingId)
      .then((l) => live && setRead({ listingId, lister: l }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [listingId]);

  const lister = read?.listingId === listingId ? read.lister : null;
  if (!lister) return null;
  const Icon = lister.kind === 'agency' ? Building2 : User;
  const openAgency = () => {
    if (!lister.agency_slug) return;
    Linking.openURL(`${appConfig.supportWebsite}/${locale}/agencies/${lister.agency_slug}`).catch(() => Alert.alert(t('about.linkError')));
  };

  return (
    <View className="gap-3">
      <Heading level="h3">{t('listing.listedBy')}</Heading>
      <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
        <View className="flex-row items-center gap-3">
          <View className="h-12 w-12 items-center justify-center rounded-full bg-brand-tint">
            <Icon size={22} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <View className="flex-1">
            <Body className="font-semibold">{lister.name}</Body>
            <Caption>{lister.kind === 'agency' ? t('listerCard.agency') : t('listerCard.individual')}</Caption>
          </View>
          {lister.trust_badges.includes('verified_agency') || lister.trust_badges.includes('verified_owner') ? (
            <BadgeCheck size={20} color={colors.brand.primary} strokeWidth={2} />
          ) : null}
        </View>
        <View className="flex-row flex-wrap gap-2">
          <TrustBadges badges={lister.trust_badges} card />
        </View>
        <StatusBadges badges={lister.status_badges} memberSince={lister.member_since} />
        {lister.agency_slug ? (
          <Pressable accessibilityRole="link" onPress={openAgency}>
            <Body className="font-medium text-brand-primary">{t('listerCard.viewAgency')}</Body>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
