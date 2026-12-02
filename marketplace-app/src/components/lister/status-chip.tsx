import { View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { isListingStatus, type ListingStatus } from '@/lib/listing-status';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';

const STYLE: Record<ListingStatus, { container: string; label: string }> = {
  draft: { container: 'bg-card-border', label: 'text-ink-secondary' },
  pending_payment: { container: 'bg-gold-bg', label: 'text-gold' },
  pending_review: { container: 'bg-gold-bg', label: 'text-gold' },
  active: { container: 'bg-brand-primary', label: 'text-white' },
  paused: { container: 'bg-card-border', label: 'text-ink-secondary' },
  under_offer: { container: 'bg-gold-bg', label: 'text-gold' },
  rented: { container: 'bg-card-border', label: 'text-ink-secondary' },
  sold: { container: 'bg-card-border', label: 'text-ink-secondary' },
  expired: { container: 'bg-danger-bg', label: 'text-danger' },
  rejected: { container: 'bg-danger-bg', label: 'text-danger' },
  removed: { container: 'bg-danger-bg', label: 'text-danger' },
  archived: { container: 'bg-card-border', label: 'text-ink-secondary' },
};

/** The status of a listing as a coloured pill, in the app's language. */
export function ListingStatusChip({ status }: { status: string }) {
  const { t } = useTranslation();
  const known = isListingStatus(status) ? status : 'draft';
  const s = STYLE[known];
  return (
    <View className={cn('self-start rounded-pill px-2.5 py-1', s.container)}>
      <Caption className={cn('font-semibold', s.label)}>{t(`lister.status.${known}` as MessageKey)}</Caption>
    </View>
  );
}
