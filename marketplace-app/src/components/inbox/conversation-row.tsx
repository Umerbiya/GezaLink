import { VolumeX } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { PersonAvatar } from '@/components/inbox/person-avatar';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { listTime, unreadBadgeText } from '@/lib/inbox';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import type { ConversationView } from '@/services/api/conversations-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** One thread in the inbox: the other person, the listing, the last line, the time and the unread count. */
export function ConversationRow({ c, onPress }: { c: ConversationView; onPress: () => void }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const badge = unreadBadgeText(c.unread_count);
  const last = c.last_message;
  const preview = !last
    ? ''
    : last.deleted
      ? t('inbox.preview.deleted')
      : last.kind === 'text'
        ? (last.body ?? '')
        : last.kind === 'image'
          ? last.body
            ? `${t('inbox.preview.photo')} · ${last.body}`
            : t('inbox.preview.photo')
          : t(`inbox.preview.${last.kind}` as MessageKey);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${c.counterpart.name}. ${c.listing.title}. ${c.listing.reference_number}. ${preview}${badge ? `. ${t('inbox.unreadCount', { count: c.unread_count })}` : ''}`}
      onPress={onPress}
      className="flex-row items-start gap-3 border-b border-card-border bg-card-bg px-4 py-3"
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      <PersonAvatar name={c.counterpart.name} avatar={c.counterpart.avatar} />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-baseline justify-between gap-2">
          <Body className={cn('flex-1', badge ? 'font-bold' : 'font-semibold')} numberOfLines={1}>
            {c.counterpart.name}
          </Body>
          {last ? <Caption className="text-ink-muted">{listTime(last.at)}</Caption> : null}
        </View>
        <Caption className="text-ink-muted" numberOfLines={1}>
          {c.listing.title} · {c.listing.reference_number}
        </Caption>
        <View className="flex-row items-center gap-2">
          <Body muted={!badge} className={cn('flex-1 text-[14px]', badge && 'font-medium')} numberOfLines={1}>
            {preview}
          </Body>
          {c.muted ? <VolumeX size={14} color={colors.ink.muted} strokeWidth={2} accessibilityLabel={t('inbox.muted')} /> : null}
          {badge ? (
            <View className="min-w-[20px] items-center rounded-full bg-brand-primary px-1.5 py-0.5">
              <Caption className="text-[11px] font-bold text-white">{badge}</Caption>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}
