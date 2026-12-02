import { useTranslations } from 'next-intl';
import {
  cardTrustBadges,
  isStatusBadge,
  orderedTrustBadges,
  StatusBadge,
  TrustBadge,
  type StatusBadgeName,
} from '@Gezalink/ui-web/badges';

/**
 * The public marketplace's badges, translated (decision D17, S3.4). The shapes and the wording rules are in `@Gezalink/ui-web/badges`;
 * this adds the `badges.*` messages (en + am), so a card, a listing page and a profile say the same thing in the same words.
 *
 * Trust badges and status badges are rendered by two components on purpose: they look different (shield and the `trust` colour
 * against a neutral pill) and a status badge never says "verified". `badges-wording.test.ts` pins the second rule on both catalogs.
 */

/** Trust badges for a listing card (`card`: no phone badge) or a profile (all three). `badges` is what the database derived. */
export function TrustBadges({
  badges,
  card = false,
  size = 'md',
  iconOnly = false,
  className,
}: {
  badges: readonly string[] | null | undefined;
  /** A listing card or listing page never shows `phone_verified`: it belongs to the profile (D17). */
  card?: boolean;
  size?: 'sm' | 'md';
  iconOnly?: boolean;
  className?: string;
}) {
  const t = useTranslations('badges.trust');
  const names = card ? cardTrustBadges(badges ?? []) : orderedTrustBadges(badges ?? []);
  if (names.length === 0) return null;
  return (
    <>
      {names.map((b) => (
        <TrustBadge key={b} badge={b} label={t(`${b}.label`)} tooltip={t(`${b}.tooltip`)} size={size} iconOnly={iconOnly} className={className} />
      ))}
    </>
  );
}

/** Status badges for a profile or agency page. `member_since` needs the year. */
export function StatusBadges({
  badges,
  memberSince,
  size = 'md',
  className,
}: {
  badges: readonly string[] | null | undefined;
  memberSince?: number | null;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const t = useTranslations('badges.status');
  const names = (badges ?? []).filter((b): b is StatusBadgeName => isStatusBadge(b));
  const shown = names.filter((b) => b !== 'member_since' || memberSince != null);
  if (shown.length === 0) return null;
  return (
    <>
      {shown.map((b) => (
        <StatusBadge
          key={b}
          badge={b}
          label={b === 'member_since' ? t('member_since.label', { year: memberSince ?? 0 }) : t(`${b}.label`)}
          tooltip={b === 'member_since' ? t('member_since.tooltip', { year: memberSince ?? 0 }) : t(`${b}.tooltip`)}
          size={size}
          className={className}
        />
      ))}
    </>
  );
}
