import { Image } from 'expo-image';
import { ChevronRight, Home, Pause, Pencil, Play, RefreshCw, RotateCcw, Rocket, Send, Tag, Trash2, Undo2, Wallet } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { ListingStatusChip } from '@/components/lister/status-chip';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatAmount } from '@/lib/format';
import { boostOffered } from '@/lib/app-flags';
import { actionsFor, daysLeft, type ListingAction } from '@/lib/listing-status';
import { resolveMediaUrl } from '@/lib/media-url';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { useFlags } from '@/providers/remote-config-provider';
import type { MyListingRow } from '@/services/api/my-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';

const ACTION_ICON: Record<ListingAction, IconComponent> = {
  edit: Pencil,
  boost: Rocket,
  submit: Send,
  pay: Wallet,
  cancelSubmission: Undo2,
  pause: Pause,
  resume: Play,
  markRented: Tag,
  markSold: Tag,
  reopen: RotateCcw,
  renew: RefreshCw,
  archive: Trash2,
};

export const ACTION_LABEL: Record<ListingAction, MessageKey> = {
  edit: 'lister.action.edit',
  boost: 'lister.action.boost',
  submit: 'lister.action.submit',
  pay: 'lister.action.pay',
  cancelSubmission: 'lister.action.cancelSubmission',
  pause: 'lister.action.pause',
  resume: 'lister.action.resume',
  markRented: 'lister.action.markRented',
  markSold: 'lister.action.markSold',
  reopen: 'lister.action.reopen',
  renew: 'lister.action.renew',
  archive: 'lister.action.archive',
};

/** One action as a text button with an icon. Delete is red. */
export function ActionButton({ action, onPress }: { action: ListingAction; onPress: () => void }) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const Icon = ACTION_ICON[action];
  const danger = action === 'archive';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-1.5 rounded-field px-3 py-2"
      style={({ pressed }) => (pressed ? { opacity: 0.55 } : undefined)}
    >
      <Icon size={15} color={danger ? colors.danger : colors.brand.primary} strokeWidth={2} />
      <Caption className={cn('font-semibold', danger ? 'text-danger' : 'text-brand-primary')}>{t(ACTION_LABEL[action])}</Caption>
    </Pressable>
  );
}

/** "Ends in 5 days" for a listing about to end, nothing for one with plenty of time. */
function EndingNote({ row }: { row: Pick<MyListingRow, 'status' | 'expires_at'> }) {
  const { t } = useTranslation();
  if (row.status !== 'active' && row.status !== 'paused') return null;
  const days = daysLeft(row.expires_at);
  if (days === null || days > 7) return null;
  const text = days < 0 ? t('lister.ended') : days === 0 ? t('lister.endsToday') : t('lister.endsOn', { count: days });
  return <Caption className="font-semibold text-gold">{text}</Caption>;
}

/** A listing in My listings: cover, title, price, status, and the actions its status allows. */
export function ListingCard({ row, onOpen, onAction }: { row: MyListingRow; onOpen: () => void; onAction: (a: ListingAction) => void }) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const cover = row.cover_url ? resolveMediaUrl(row.cover_url) : null;
  const price = `${formatAmount(row.price)} ETB`;
  const actions = actionsFor(row.status, row.purpose, boostOffered(useFlags()));
  const place = [row.subcity_name, row.city_name].filter(Boolean).join(', ');

  return (
    <View className="overflow-hidden rounded-card border border-card-border bg-card-bg shadow-sm">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('lister.openA11y', { title: row.title || t('lister.untitled') })}
        onPress={onOpen}
        className="flex-row gap-3 p-3"
        style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
      >
        {cover ? (
          <Image source={{ uri: cover }} style={{ width: 84, height: 84, borderRadius: 12 }} contentFit="cover" alt="" />
        ) : (
          <View className="h-[84px] w-[84px] items-center justify-center rounded-[12px] bg-brand-tint">
            <Home size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
        )}
        <View className="flex-1 justify-between py-0.5">
          <View className="gap-1">
            <Body className="font-semibold" numberOfLines={1}>{row.title || t('lister.untitled')}</Body>
            <Caption selectable className="text-ink-muted">{row.reference_number}</Caption>
            {place ? <Caption numberOfLines={1}>{place}</Caption> : null}
            <Body className="text-[14px] font-bold text-brand-dark">
              {row.purpose === 'rent' ? t('lister.detail.perMonth', { price }) : price}
            </Body>
          </View>
          <View className="flex-row flex-wrap items-center gap-2">
            <ListingStatusChip status={row.status} />
            {row.pending_revision_id ? <Caption className="font-semibold text-gold">{t('lister.revisionBadge')}</Caption> : null}
            <EndingNote row={row} />
          </View>
        </View>
        <View className="justify-center">
          <ChevronRight size={20} color={colors.ink.muted} strokeWidth={2} />
        </View>
      </Pressable>

      {actions.length > 0 ? (
        <View className="flex-row flex-wrap items-center border-t border-card-border px-1.5 py-1">
          {actions.map((a) => (
            <ActionButton key={a} action={a} onPress={() => onAction(a)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
