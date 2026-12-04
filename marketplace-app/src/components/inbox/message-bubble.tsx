import { Image } from 'expo-image';
import { AlertCircle, Check, CheckCheck, Clock } from 'lucide-react-native';
import { type ReactNode } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';

import { OfferCard } from '@/components/offers/offer-card';
import { ViewingCard } from '@/components/viewings/viewing-card';
import { Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { chatErrorMessage } from '@/lib/chat-errors';
import { clockTime, type QueuedMessage } from '@/lib/inbox';
import { detectHint } from '@/lib/message-hint';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import type { ConversationHeader, MessageView } from '@/services/api/conversations-repo';
import type { OfferView } from '@/services/api/offers-repo';
import type { ViewingView } from '@/services/api/viewings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const URL_RE = /(https?:\/\/[^\s<>"']+)/g;

/** Text with its links made tappable. A link is shown and opened, never previewed (spec §1); only http(s) is matched. */
function LinkedText({ text, color, linkColor }: { text: string; color: string; linkColor: string }) {
  return (
    <Text style={{ color, fontSize: 15, lineHeight: 21 }} selectable>
      {text.split(URL_RE).map((part, i) =>
        i % 2 === 1 ? (
          <Text key={i} style={{ color: linkColor, textDecorationLine: 'underline' }} onPress={() => void Linking.openURL(part).catch(() => {})}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

/** What the person sees under their own latest message. */
function Tick({ state }: { state: 'queued' | 'sending' | 'sent' | 'seen' }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const icon =
    state === 'seen' ? (
      <CheckCheck size={13} color={colors.brand.primary} strokeWidth={2.5} />
    ) : state === 'sent' ? (
      <Check size={13} color={colors.ink.muted} strokeWidth={2.5} />
    ) : state === 'queued' ? (
      <Clock size={13} color={colors.ink.muted} strokeWidth={2.5} />
    ) : (
      <ActivityIndicator size="small" color={colors.ink.muted} style={{ transform: [{ scale: 0.6 }] }} />
    );
  return (
    <View className="flex-row items-center gap-1" accessibilityLabel={t(`inbox.delivery.${state}` as MessageKey)}>
      {icon}
      <Caption className="text-[11px] text-ink-muted">{t(`inbox.delivery.${state}` as MessageKey)}</Caption>
    </View>
  );
}

/**
 * One line of a thread (S5.6): a text or photo bubble, a system line, or an offer / viewing card rendered from the LIVE record (so it shows
 * its current state and the buttons that apply to the reader). A long press opens the message's actions.
 */
export function MessageBubble({
  m,
  head,
  delivery,
  onLongPress,
  onCardChange,
}: {
  m: MessageView;
  head: ConversationHeader;
  delivery: 'sent' | 'seen' | null;
  onLongPress: (m: MessageView) => void;
  onCardChange: () => void;
}) {
  const { t } = useTranslation();
  const colors = useThemeColors();

  if (m.kind === 'system') {
    const key = `inbox.system.${m.system_code ?? ''}` as MessageKey;
    const text = t(key);
    return (
      <View className="my-2 items-center px-6">
        <Caption className="rounded-full bg-card-border px-3 py-1 text-center text-ink-secondary">{text === key ? t('inbox.system.generic') : text}</Caption>
      </View>
    );
  }

  if ((m.kind === 'offer' && m.offer) || (m.kind === 'viewing' && m.viewing)) {
    // The thread's header carries the listing and the other person; the live record carries the rest.
    const listing = head.listing;
    const card: ReactNode =
      m.kind === 'offer' && m.offer ? (
        <OfferCard
          key={`${m.offer.id}:${m.offer.updated_at}`}
          offer={{ ...m.offer, listing, counterpart: head.counterpart } as OfferView}
          showListing={false}
          onChange={onCardChange}
        />
      ) : m.viewing ? (
        <ViewingCard
          key={`${m.viewing.id}:${m.viewing.updated_at}`}
          viewing={{ ...m.viewing, listing: { ...listing, area: '' }, counterpart: head.counterpart } as ViewingView}
          showListing={false}
          onChange={onCardChange}
        />
      ) : null;
    return (
      <View className="my-2 px-4">
        {card}
        <Caption className={cn('mt-1 text-[11px] text-ink-muted', m.mine ? 'text-right' : 'text-left')}>{clockTime(m.created_at)}</Caption>
      </View>
    );
  }

  const mine = m.mine;
  const hint = !mine ? detectHint(m.body) : null;
  const fg = mine ? colors.white : colors.ink.DEFAULT;
  return (
    <View className={cn('my-0.5 px-3', mine ? 'items-end' : 'items-start')}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={m.deleted ? t('inbox.deleted') : (m.body ?? t('inbox.preview.photo'))}
        accessibilityHint={t('inbox.menu.title')}
        onLongPress={() => !m.deleted && onLongPress(m)}
        delayLongPress={300}
        className={cn(
          'max-w-[84%] rounded-2xl px-3.5 py-2',
          mine ? 'rounded-br-md bg-brand-primary' : 'rounded-bl-md bg-card-border',
          m.deleted && 'border border-card-border bg-transparent',
        )}
      >
        {m.deleted ? (
          <Text style={{ color: colors.ink.muted, fontSize: 15, fontStyle: 'italic' }}>{t('inbox.deleted')}</Text>
        ) : (
          <View className="gap-1.5">
            {m.attachments.length > 0 ? (
              <View className="flex-row flex-wrap gap-1">
                {m.attachments.map((a) =>
                  a.url ? (
                    <Pressable key={a.key} onPress={() => void Linking.openURL(a.url!).catch(() => {})} accessibilityRole="imagebutton" accessibilityLabel={t('inbox.preview.photo')}>
                      <Image source={{ uri: a.url }} style={{ width: m.attachments.length > 1 ? 120 : 220, height: m.attachments.length > 1 ? 120 : 160, borderRadius: 12 }} contentFit="cover" />
                    </Pressable>
                  ) : (
                    <View key={a.key} className="h-20 w-28 items-center justify-center rounded-xl bg-black/10">
                      <Caption style={{ color: fg }}>{t('inbox.photoUnavailable')}</Caption>
                    </View>
                  ),
                )}
              </View>
            ) : null}
            {m.body ? <LinkedText text={m.body} color={fg} linkColor={mine ? colors.white : colors.brand.primary} /> : null}
          </View>
        )}
      </Pressable>
      {hint ? <Caption className="mx-1 mt-1 max-w-[84%] text-gold">{t(`inbox.hint.${hint}` as MessageKey)}</Caption> : null}
      <View className="mx-1 mt-0.5 flex-row items-center gap-2">
        <Caption className="text-[11px] text-ink-muted">
          {clockTime(m.created_at)}
          {m.edited_at && !m.deleted ? ` · ${t('inbox.edited')}` : ''}
        </Caption>
        {mine && delivery ? <Tick state={delivery} /> : null}
      </View>
    </View>
  );
}

/** A message the person sent that the server has not confirmed: waiting, sending, or failed with Retry and Discard. */
export function QueuedBubble({ q, onRetry, onDiscard }: { q: QueuedMessage; onRetry: () => void; onDiscard: () => void }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const failed = q.state === 'failed';
  return (
    <View className="my-0.5 items-end px-3">
      <View className={cn('max-w-[84%] rounded-2xl rounded-br-md px-3.5 py-2', failed ? 'border border-danger bg-danger-bg' : 'bg-brand-primary opacity-70')}>
        {q.local_images.length > 0 ? (
          <View className="mb-1 flex-row flex-wrap gap-1">
            {q.local_images.map((uri) => (
              <Image key={uri} source={{ uri }} style={{ width: 80, height: 80, borderRadius: 10 }} contentFit="cover" />
            ))}
          </View>
        ) : null}
        {q.body ? <Text style={{ color: failed ? colors.ink.DEFAULT : colors.white, fontSize: 15, lineHeight: 21 }}>{q.body}</Text> : null}
      </View>
      <View className="mx-1 mt-0.5 flex-row flex-wrap items-center justify-end gap-x-3 gap-y-0.5" accessibilityLiveRegion="polite">
        {failed ? (
          <>
            <View className="flex-row items-center gap-1">
              <AlertCircle size={13} color={colors.danger} strokeWidth={2.5} />
              <Caption className="text-[11px] text-danger">{q.error ? chatErrorMessage({ message: q.error }, t) : t('inbox.failed')}</Caption>
            </View>
            <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8}>
              <Caption className="text-[12px] font-semibold text-brand-primary">{t('inbox.retry')}</Caption>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onDiscard} hitSlop={8}>
              <Caption className="text-[12px] text-ink-muted">{t('inbox.discard')}</Caption>
            </Pressable>
          </>
        ) : (
          <Tick state={q.state === 'sending' ? 'sending' : 'queued'} />
        )}
      </View>
    </View>
  );
}
