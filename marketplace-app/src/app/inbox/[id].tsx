import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ellipsis } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, Pressable, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';

import { ActionSheet, type SheetAction } from '@/components/inbox/action-sheet';
import { Composer } from '@/components/inbox/composer';
import { MessageBubble, QueuedBubble } from '@/components/inbox/message-bubble';
import { QuickReplies } from '@/components/inbox/quick-replies';
import { EditSheet, ReportSheet } from '@/components/inbox/thread-dialogs';
import { TrustBadges } from '@/components/badges/TrustBadges';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { chatErrorMessage } from '@/lib/chat-errors';
import { formatPrice } from '@/lib/format';
import {
  dayHeading,
  deliveryOf,
  mergeMessages,
  phraseText,
  reconcilePending,
  STARTER_PROMPTS,
  withDaySeparators,
  withinEditWindow,
  type ThreadRow,
} from '@/lib/inbox';
import { resolveMediaUrl } from '@/lib/media-url';
import type { MessageKey } from '@/i18n/messages';
import { useInbox } from '@/providers/inbox-provider';
import { useTranslation } from '@/providers/locale-provider';
import type { ChatPhoto } from '@/services/api/chat-media';
import {
  blockUser,
  deleteMessage,
  editMessage,
  fetchConversation,
  fetchMessages,
  hideMessage,
  markRead,
  reportMessage,
  setArchived,
  setMuted,
  unblockUser,
  type ConversationHeader,
  type MessageView,
  type ReportReason,
} from '@/services/api/conversations-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** Seconds between refetches while the thread is open and the app is in the foreground (the app has no realtime socket). */
const POLL_MS = 5_000;

type Row = ThreadRow<MessageView> | { type: 'queued'; id: string };

/**
 * One conversation (S5.6, spec `engagement.md` §1 "Professional UX requirements"): the other person and the listing in the header, the
 * messages with day separators, offer and viewing cards rendered from their live records, a delivery state under your own latest message,
 * quick replies for a lister and starter prompts for a seeker, and a keyboard-safe composer with photos from the library or the camera.
 *
 * Sending goes through the app's outgoing queue (`inbox-provider.tsx`): the message shows at once, is kept on the device, and goes out as
 * soon as there is a connection, with a `client_id` so a retry is never a duplicate. A push for this thread opens this screen.
 */
export default function ThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const { t, locale } = useTranslation();
  const { queue, enqueue, retry, discard, sentTick, refreshUnread } = useInbox();
  const conversationId = typeof id === 'string' ? id : '';

  const [head, setHead] = useState<ConversationHeader | null>(null);
  const [latest, setLatest] = useState<MessageView[]>([]);
  const [older, setOlder] = useState<MessageView[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [photos, setPhotos] = useState<ChatPhoto[]>([]);
  const [menu, setMenu] = useState(false);
  const [selected, setSelected] = useState<MessageView | null>(null);
  const [editing, setEditing] = useState<MessageView | null>(null);
  const [reporting, setReporting] = useState<MessageView | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | undefined>();
  const markedSeq = useRef(0);
  const olderLoaded = useRef(false);

  const load = useCallback(async () => {
    if (!conversationId) return;
    try {
      const [h, page] = await Promise.all([fetchConversation(conversationId), fetchMessages(conversationId)]);
      setHead(h);
      setLatest(page.items);
      if (!olderLoaded.current) setHasMore(page.has_more);
      setError(undefined);
    } catch (err) {
      setError(chatErrorMessage(err, t));
    } finally {
      setLoading(false);
    }
  }, [conversationId, t]);

  // Read it when the screen comes into focus, then again every few seconds while it is open and the app is in the foreground.
  useFocusEffect(
    useCallback(() => {
      void sentTick; // a message of the outgoing queue reached the server: read the thread again
      void load();
      let timer: ReturnType<typeof setInterval> | null = setInterval(() => void load(), POLL_MS);
      const sub = AppState.addEventListener('change', (state) => {
        if (timer) clearInterval(timer);
        timer = null;
        if (state === 'active') {
          void load();
          timer = setInterval(() => void load(), POLL_MS);
        }
      });
      return () => {
        if (timer) clearInterval(timer);
        sub.remove();
      };
    }, [load, sentTick]),
  );

  const messages = useMemo(() => mergeMessages(older, latest).filter((m) => !hidden.has(m.id)), [older, latest, hidden]);
  const queued = useMemo(
    () => reconcilePending(messages, queue.filter((q) => q.conversation_id === conversationId)),
    [messages, queue, conversationId],
  );
  const lastMineSeq = useMemo(() => [...messages].reverse().find((m) => m.mine && !m.deleted)?.seq ?? 0, [messages]);

  // The read pointer follows what the reader has seen: the newest message of the other side.
  useEffect(() => {
    if (!head) return;
    const newest = [...messages].reverse().find((m) => !m.mine && m.kind !== 'system');
    if (!newest || newest.seq <= head.read_seq || newest.seq <= markedSeq.current) return;
    markedSeq.current = newest.seq;
    void markRead(conversationId, newest.id)
      .then(() => refreshUnread())
      .catch(() => {
        markedSeq.current = 0;
      });
  }, [messages, head, conversationId, refreshUnread]);

  // The list is inverted (newest at the bottom, anchored there), so its data runs newest first.
  const rows = useMemo<Row[]>(() => {
    const day = withDaySeparators(messages, new Date());
    const list: Row[] = [...day, ...queued.map((q) => ({ type: 'queued' as const, id: q.client_id }))];
    return list.reverse();
  }, [messages, queued]);

  const loadEarlier = async () => {
    const oldest = messages[0];
    if (!oldest || loadingOlder || !hasMore) return;
    setLoadingOlder(true);
    try {
      const page = await fetchMessages(conversationId, oldest.id);
      olderLoaded.current = true;
      setOlder((prev) => mergeMessages(prev, page.items));
      setHasMore(page.has_more);
    } catch (err) {
      Alert.alert(t('inbox.title'), chatErrorMessage(err, t));
    } finally {
      setLoadingOlder(false);
    }
  };

  const send = () => {
    const body = draft.trim();
    if (!body && photos.length === 0) return;
    enqueue({ conversationId, body: body || null, photos });
    setDraft('');
    setPhotos([]);
  };

  const fill = (text: string) => setDraft((d) => (d.trim() ? `${d.trim()} ${text}` : text));
  const fail = (err: unknown) => Alert.alert(t('inbox.title'), chatErrorMessage(err, t));

  // ----- message actions ----------------------------------------------------------------------

  const messageActions = (m: MessageView): SheetAction[] => {
    const mine = m.mine;
    const live = withinEditWindow(m.created_at);
    const list: SheetAction[] = [];
    if (mine && live && m.kind === 'text') list.push({ key: 'edit', label: t('inbox.message.edit'), onPress: () => setEditing(m) });
    if (mine && live) {
      list.push({
        key: 'delete',
        label: t('inbox.message.deleteForAll'),
        destructive: true,
        onPress: () =>
          void deleteMessage(m.id)
            .then((next) => setLatest((prev) => mergeMessages(prev, [next])))
            .catch(fail),
      });
    }
    list.push({
      key: 'hide',
      label: t('inbox.message.hide'),
      onPress: () =>
        void hideMessage(m.id)
          .then(() => setHidden((prev) => new Set(prev).add(m.id)))
          .catch(fail),
    });
    if (!mine) list.push({ key: 'report', label: t('inbox.message.report'), destructive: true, onPress: () => setReporting(m) });
    return list;
  };

  const saveEdit = async (text: string) => {
    if (!editing) return;
    setBusy(true);
    setSheetError(undefined);
    try {
      const next = await editMessage(editing.id, text);
      setLatest((prev) => mergeMessages(prev, [next]));
      setOlder((prev) => prev.map((o) => (o.id === next.id ? next : o)));
      setEditing(null);
    } catch (err) {
      setSheetError(chatErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const submitReport = async (reason: ReportReason, note: string) => {
    if (!reporting) return;
    setBusy(true);
    setSheetError(undefined);
    try {
      await reportMessage(reporting.id, reason, note);
      setReporting(null);
      Alert.alert(t('inbox.report.title'), t('inbox.report.sent'));
    } catch (err) {
      setSheetError(chatErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  // ----- conversation actions -----------------------------------------------------------------

  const conversationActions = (h: ConversationHeader): SheetAction[] => [
    {
      key: 'mute',
      label: h.muted ? t('inbox.menu.unmute') : t('inbox.menu.mute'),
      onPress: () => void setMuted(conversationId, !h.muted).then(load).catch(fail),
    },
    {
      key: 'archive',
      label: h.archived ? t('inbox.menu.unarchive') : t('inbox.menu.archive'),
      onPress: () =>
        void setArchived(conversationId, !h.archived)
          .then(() => (h.archived ? load() : router.back()))
          .catch(fail),
    },
    {
      key: 'block',
      label: h.status === 'blocked' ? t('inbox.menu.unblock') : t('inbox.menu.block'),
      destructive: h.status !== 'blocked',
      onPress: () => {
        const blocked = h.status === 'blocked';
        Alert.alert(t(blocked ? 'inbox.unblock.title' : 'inbox.block.title', { name: h.counterpart.name }), t(blocked ? 'inbox.unblock.body' : 'inbox.block.body'), [
          { text: t('inbox.cancel'), style: 'cancel' },
          {
            text: blocked ? t('inbox.menu.unblock') : t('inbox.menu.block'),
            style: blocked ? 'default' : 'destructive',
            onPress: () =>
              void (blocked ? unblockUser(h.counterpart.id) : blockUser(h.counterpart.id))
                .then(() => {
                  refreshUnread();
                  if (blocked) return load();
                  Alert.alert(t('inbox.title'), t('inbox.blocked'));
                  router.back();
                })
                .catch(fail),
          },
        ]);
      },
    },
  ];

  // ----- render -------------------------------------------------------------------------------

  if (loading) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
        <ScreenHeader title={t('inbox.title')} onBack={() => router.back()} />
        <View className="flex-1 items-center justify-center"><ActivityIndicator color={colors.brand.primary} /></View>
      </SafeAreaView>
    );
  }
  if (!head) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
        <ScreenHeader title={t('inbox.title')} onBack={() => router.back()} />
        <View className="flex-1 items-center justify-center gap-3 px-8">
          <Body muted className="text-center">{error ?? t('inbox.loadError')}</Body>
          <Button label={t('inbox.retry')} variant="secondary" onPress={() => void load()} />
        </View>
      </SafeAreaView>
    );
  }

  const cover = head.listing.photo ? resolveMediaUrl(head.listing.photo) : null;
  const statusKey = `inbox.listingStatus.${head.listing.status}` as MessageKey;
  const statusText = head.listing.status !== 'active' ? t(statusKey) : '';
  const isEmpty = messages.length === 0 && queued.length === 0;

  const renderRow = ({ item }: { item: Row }) => {
    if (item.type === 'day') {
      return (
        <View className="my-3 items-center">
          <Caption className="rounded-full bg-card-border px-3 py-1 text-ink-secondary">
            {item.kind === 'date' ? dayHeading(item.key) : t(`inbox.day.${item.kind}` as MessageKey)}
          </Caption>
        </View>
      );
    }
    if (item.type === 'queued') {
      const q = queued.find((x) => x.client_id === item.id);
      return q ? <QueuedBubble q={q} onRetry={() => retry(q.client_id)} onDiscard={() => discard(q.client_id)} /> : null;
    }
    const m = item.message;
    return (
      <MessageBubble
        m={m}
        head={head}
        delivery={m.mine && m.seq === lastMineSeq ? deliveryOf(m.seq, head.counterpart_read_seq) : null}
        onLongPress={setSelected}
        onCardChange={() => void load()}
      />
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader
        title={head.counterpart.name}
        subtitle={head.listing.title}
        onBack={() => router.back()}
        rightActions={<IconButton accessibilityLabel={t('inbox.menu.title')} onPress={() => setMenu(true)} icon={<Ellipsis size={22} color={colors.ink.DEFAULT} strokeWidth={2} />} />}
      />
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${t('inbox.viewListing')}: ${head.listing.title}`}
        onPress={() => router.push({ pathname: '/listing/[id]', params: { id: head.listing.id } })}
        className="flex-row items-center gap-3 border-b border-card-border bg-card-bg px-4 py-2"
      >
        {cover ? <Image source={{ uri: cover }} style={{ width: 40, height: 40, borderRadius: 8 }} contentFit="cover" /> : <View className="h-10 w-10 rounded-lg bg-card-border" />}
        <View className="min-w-0 flex-1">
          <Body className="text-[14px] font-medium" numberOfLines={1}>{head.listing.title}</Body>
          <Caption selectable className="text-ink-muted">{head.listing.reference_number}</Caption>
          <Caption className="text-ink-muted" numberOfLines={1}>
            {formatPrice(Number(head.listing.price), head.listing.purpose === 'sale' ? 'sale' : 'month')}
            {statusText ? ` · ${statusText}` : ''}
          </Caption>
        </View>
        <View className="items-end gap-1">
          <TrustBadges badges={head.counterpart.trust_badges} size="sm" iconOnly />
        </View>
      </Pressable>

      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {isEmpty ? (
          <View className="flex-1 items-center justify-center gap-3 px-6">
            <Body className="font-semibold">{head.my_role === 'seeker' ? t('inbox.starters.title') : t('inbox.emptyThread')}</Body>
            {head.my_role === 'seeker' && head.can_send
              ? STARTER_PROMPTS.map((p) => {
                  const text = phraseText(p, locale === 'am' ? 'am' : 'en');
                  return (
                    <Pressable key={p.id} accessibilityRole="button" onPress={() => fill(text)} className="w-full rounded-2xl border border-card-border bg-card-bg px-4 py-3" style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}>
                      <Body className="text-center">{text}</Body>
                    </Pressable>
                  );
                })
              : null}
          </View>
        ) : (
          <FlatList
            data={rows}
            inverted
            keyExtractor={(r) => (r.type === 'day' ? `d-${r.key}` : r.type === 'queued' ? `q-${r.id}` : r.message.id)}
            renderItem={renderRow}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onEndReached={() => void loadEarlier()}
            onEndReachedThreshold={0.4}
            ListFooterComponent={
              hasMore ? (
                <View className="items-center py-3">
                  {loadingOlder ? <ActivityIndicator color={colors.brand.primary} /> : <Button label={t('inbox.loadEarlier')} variant="ghost" onPress={() => void loadEarlier()} />}
                </View>
              ) : undefined
            }
            contentContainerStyle={{ paddingVertical: 8 }}
          />
        )}

        {head.can_send ? (
          <>
            {head.my_role === 'lister' ? <QuickReplies onPick={fill} /> : null}
            <Composer value={draft} onChange={setDraft} photos={photos} onPhotos={setPhotos} onSend={send} />
          </>
        ) : (
          <View className="border-t border-card-border bg-card-bg px-4 py-4">
            <Caption className="text-center text-ink-secondary">{chatErrorMessage({ message: head.status === 'blocked' ? 'conversation_blocked' : 'conversation_closed' }, t)}</Caption>
          </View>
        )}
      </KeyboardAvoidingView>

      <ActionSheet visible={menu} title={head.counterpart.name} actions={conversationActions(head)} onClose={() => setMenu(false)} />
      <ActionSheet visible={selected !== null} actions={selected ? messageActions(selected) : []} onClose={() => setSelected(null)} />
      <EditSheet key={editing?.id ?? 'closed'} initial={editing ? (editing.body ?? '') : null} busy={busy} error={sheetError} onSave={(text) => void saveEdit(text)} onClose={() => { setEditing(null); setSheetError(undefined); }} />
      <ReportSheet visible={reporting !== null} busy={busy} error={sheetError} onSubmit={(r, n) => void submitReport(r, n)} onClose={() => { setReporting(null); setSheetError(undefined); }} />
    </SafeAreaView>
  );
}
