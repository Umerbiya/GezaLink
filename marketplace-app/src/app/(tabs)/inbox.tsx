import { useFocusEffect, useRouter } from 'expo-router';
import { MessageSquare } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ConversationRow } from '@/components/inbox/conversation-row';
import { useTabBarHeight } from '@/components/navigation/use-tab-bar-height';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterTabBar } from '@/components/ui/filter-tab-bar';
import { SearchBar } from '@/components/ui/search-bar';
import { Body, Heading } from '@/components/ui/typography';
import { chatErrorMessage } from '@/lib/chat-errors';
import type { MessageKey } from '@/i18n/messages';
import { useInbox } from '@/providers/inbox-provider';
import { useTranslation } from '@/providers/locale-provider';
import { fetchConversations, type ConversationView, type InboxBox } from '@/services/api/conversations-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const BOXES: InboxBox[] = ['all', 'buying', 'listings', 'archived'];
/** The list asks again this often while the tab is on screen (the app has no realtime socket). */
const POLL_MS = 20_000;

/**
 * The Inbox tab (S5.6, spec `engagement.md` §1): tabs All / Buying & renting / My listings / Archived, search by listing title or person,
 * and a row per thread with the other person, the listing, the last line, the time and an unread count. Its badge in the tab bar is the
 * same count (`useInbox().unread`). A push for a message opens the thread directly (`/inbox/<id>`).
 */
export default function InboxScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const tabBarHeight = useTabBarHeight();
  const { refreshUnread, sentTick } = useInbox();
  const [box, setBox] = useState<InboxBox>('all');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<ConversationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const id = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(id);
  }, [text]);

  const load = useCallback(
    async (mode: 'initial' | 'refresh' | 'poll' = 'initial') => {
      if (mode === 'refresh') setRefreshing(true);
      try {
        setItems(await fetchConversations(box, q));
        setError(undefined);
      } catch (err) {
        if (mode !== 'poll') setError(chatErrorMessage(err, t));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [box, q, t],
  );

  // Read it again whenever the tab comes into focus (back from a thread), and every 20 seconds while it is.
  useFocusEffect(
    useCallback(() => {
      void sentTick; // a message of the outgoing queue reached the server: read the list again
      void load('initial');
      refreshUnread();
      const id = setInterval(() => void load('poll'), POLL_MS);
      return () => clearInterval(id);
    }, [load, refreshUnread, sentTick]),
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="bg-card-bg">
        <View className="px-5 pb-2 pt-3">
          <Heading level="h2">{t('inbox.title')}</Heading>
        </View>
        <View className="px-4 pb-1">
          <SearchBar value={text} onChangeText={setText} placeholder={t('inbox.search')} />
        </View>
        <FilterTabBar
          items={BOXES.map((b) => ({ key: b, label: t(`inbox.box.${b}` as MessageKey), count: 0 }))}
          activeKey={box}
          onChange={(b) => {
            setLoading(true);
            setBox(b);
          }}
        />
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center"><ActivityIndicator color={colors.brand.primary} /></View>
      ) : error && items.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-3 px-8">
          <Body muted className="text-center">{error}</Body>
          <Button label={t('inbox.retry')} variant="secondary" onPress={() => void load('initial')} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => c.id}
          renderItem={({ item }) => <ConversationRow c={item} onPress={() => router.push({ pathname: '/inbox/[id]', params: { id: item.id } })} />}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load('refresh')} tintColor={colors.brand.primary} />}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: tabBarHeight }}
          ListEmptyComponent={
            q ? (
              <EmptyState icon={MessageSquare} title={t('inbox.emptySearch.title')} description={t('inbox.emptySearch.body')} />
            ) : (
              <EmptyState
                icon={MessageSquare}
                title={t(`inbox.empty.${box}.title` as MessageKey)}
                description={t(`inbox.empty.${box}.body` as MessageKey)}
                action={box === 'archived' ? undefined : { label: t('inbox.empty.cta'), onPress: () => router.push('/') }}
              />
            )
          }
        />
      )}
    </SafeAreaView>
  );
}
