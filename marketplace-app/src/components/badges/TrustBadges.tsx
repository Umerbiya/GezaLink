import { View } from 'react-native';

import { useTranslation } from '@/providers/locale-provider';
import {
  cardTrustBadges,
  isStatusBadge,
  orderedTrustBadges,
  statusLabelKey,
  statusTooltipKey,
  trustLabelKey,
  trustTooltipKey,
  type StatusBadgeName,
} from './badge-meta';
import { StatusBadge } from './StatusBadge';
import { TrustBadge } from './TrustBadge';

/** The trust badges of a lister, translated. `card` leaves out the phone badge (D17): a listing card or page never shows it. */
export function TrustBadges({
  badges,
  card = false,
  variant = 'inline',
  size = 'md',
  iconOnly = false,
}: {
  badges: readonly string[] | null | undefined;
  card?: boolean;
  variant?: 'inline' | 'overlay';
  size?: 'sm' | 'md';
  iconOnly?: boolean;
}) {
  const { t } = useTranslation();
  const names = card ? cardTrustBadges(badges) : orderedTrustBadges(badges);
  if (names.length === 0) return null;
  return (
    <>
      {names.map((b) => (
        <TrustBadge key={b} badge={b} label={t(trustLabelKey(b))} tooltip={t(trustTooltipKey(b))} variant={variant} size={size} iconOnly={iconOnly} />
      ))}
    </>
  );
}

/** The status badges of a profile or an agency page. `member_since` needs the year. */
export function StatusBadges({
  badges,
  memberSince,
  size = 'md',
}: {
  badges: readonly string[] | null | undefined;
  memberSince?: number | null;
  size?: 'sm' | 'md';
}) {
  const { t } = useTranslation();
  const names = (badges ?? []).filter((b): b is StatusBadgeName => isStatusBadge(b)).filter((b) => b !== 'member_since' || memberSince != null);
  if (names.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-2">
      {names.map((b) => (
        <StatusBadge
          key={b}
          badge={b}
          label={t(statusLabelKey(b), { year: memberSince ?? 0 })}
          tooltip={t(statusTooltipKey(b), { year: memberSince ?? 0 })}
          size={size}
        />
      ))}
    </View>
  );
}
