import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pencil } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, TextInput, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { normalizeQuickReplies, QUICK_REPLY_MAX_COUNT, resolveQuickReplies } from '@/lib/inbox';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

const KEY = 'gezalink.quickReplies.v1';

async function load(locale: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return Array.isArray(parsed[locale]) ? normalizeQuickReplies(parsed[locale] as unknown[]) : [];
  } catch {
    return [];
  }
}

async function save(locale: string, lines: string[]): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (lines.length === 0) delete all[locale];
    else all[locale] = lines;
    await AsyncStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: the list works for this visit only */
  }
}

/**
 * Quick replies for a lister (S5.6, spec `engagement.md` §1): the three defaults in the app's language, or the list the lister wrote (one per
 * language, kept on this device). A tap puts the line in the message box so it can be changed before it is sent.
 */
export function QuickReplies({ onPick }: { onPick: (text: string) => void }) {
  const { t, locale } = useTranslation();
  const colors = useThemeColors();
  const lang = locale === 'am' ? 'am' : 'en';
  const [custom, setCustom] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    let active = true;
    void load(lang).then((list) => active && setCustom(list));
    return () => {
      active = false;
    };
  }, [lang]);

  const replies = resolveQuickReplies(custom, lang);
  const open = useCallback(() => {
    setDraft(replies.join('\n'));
    setEditing(true);
  }, [replies]);
  const commit = async () => {
    const list = normalizeQuickReplies(draft.split('\n'));
    setCustom(list);
    setEditing(false);
    await save(lang, list);
  };

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8, gap: 8, alignItems: 'center' }} accessibilityLabel={t('inbox.quick.label')}>
        {replies.map((r) => (
          <Pressable key={r} accessibilityRole="button" onPress={() => onPick(r)} className="rounded-full border border-card-border bg-card-bg px-3.5 py-2" style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}>
            <Body className="text-[14px]">{r}</Body>
          </Pressable>
        ))}
        <Pressable accessibilityRole="button" accessibilityLabel={t('inbox.quick.edit')} onPress={open} hitSlop={8} className="h-9 w-9 items-center justify-center rounded-full">
          <Pencil size={16} color={colors.ink.muted} strokeWidth={2} />
        </Pressable>
      </ScrollView>

      <Modal visible={editing} animationType="slide" transparent onRequestClose={() => setEditing(false)}>
        <GestureHandlerRootView className="flex-1 justify-end bg-black/40">
          <View className="gap-3 rounded-t-3xl bg-card-bg p-5 pb-8">
            <Heading level="h3">{t('inbox.quick.editTitle')}</Heading>
            <Caption className="text-ink-muted">{t('inbox.quick.editHelp', { max: QUICK_REPLY_MAX_COUNT })}</Caption>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              multiline
              accessibilityLabel={t('inbox.quick.editTitle')}
              style={{ minHeight: 150, color: colors.ink.DEFAULT, fontSize: 16, padding: 12, textAlignVertical: 'top' }}
              className="rounded-2xl bg-neutral-bg"
            />
            <View className="flex-row gap-3">
              <View className="flex-1"><Button label={t('inbox.quick.reset')} variant="ghost" fullWidth onPress={() => setDraft('')} /></View>
              <View className="flex-1"><Button label={t('inbox.cancel')} variant="secondary" fullWidth onPress={() => setEditing(false)} /></View>
              <View className="flex-1"><Button label={t('inbox.save')} variant="primary" fullWidth onPress={() => void commit()} /></View>
            </View>
          </View>
        </GestureHandlerRootView>
      </Modal>
    </>
  );
}
