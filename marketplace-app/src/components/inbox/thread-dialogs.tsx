import { useState } from 'react';
import { Modal, Pressable, TextInput, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import type { ReportReason } from '@/services/api/conversations-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const REASONS: ReportReason[] = ['spam', 'harassment', 'scam', 'inappropriate', 'other'];

function Sheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView className="flex-1 bg-black/40">
        <Pressable className="flex-1" onPress={onClose} accessibilityLabel="Close" />
        <KeyboardAvoidingView behavior="padding">
          <View className="gap-3 rounded-t-3xl bg-card-bg p-5 pb-8" accessibilityViewIsModal>
            {children}
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** Change the text of your own message (the server allows it for five minutes after sending). Mount it with a `key` per message: the text starts from `initial`. */
export function EditSheet({ initial, busy, error, onSave, onClose }: { initial: string | null; busy: boolean; error?: string; onSave: (text: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const [text, setText] = useState(initial ?? '');
  return (
    <Sheet visible={initial !== null} onClose={onClose}>
      <Heading level="h3">{t('inbox.edit.title')}</Heading>
      <Caption className="text-ink-muted">{t('inbox.edit.help')}</Caption>
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        autoFocus
        accessibilityLabel={t('inbox.edit.title')}
        style={{ minHeight: 100, color: colors.ink.DEFAULT, fontSize: 16, padding: 12, textAlignVertical: 'top' }}
        className="rounded-2xl bg-neutral-bg"
      />
      {error ? <Caption className="text-danger">{error}</Caption> : null}
      <View className="flex-row gap-3">
        <View className="flex-1"><Button label={t('inbox.cancel')} variant="secondary" fullWidth onPress={onClose} /></View>
        <View className="flex-1"><Button label={t('inbox.save')} variant="primary" fullWidth loading={busy} disabled={!text.trim()} onPress={() => onSave(text)} /></View>
      </View>
    </Sheet>
  );
}

/** Report a message of the other side: a reason and an optional note; the thread joins the moderators' queue. */
export function ReportSheet({ visible, busy, error, onSubmit, onClose }: { visible: boolean; busy: boolean; error?: string; onSubmit: (reason: ReportReason, note: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const [reason, setReason] = useState<ReportReason>('spam');
  const [note, setNote] = useState('');
  return (
    <Sheet visible={visible} onClose={onClose}>
      <Heading level="h3">{t('inbox.report.title')}</Heading>
      <Caption className="text-ink-muted">{t('inbox.report.body')}</Caption>
      <View className="gap-2" accessibilityRole="radiogroup">
        {REASONS.map((r) => (
          <Pressable
            key={r}
            accessibilityRole="radio"
            accessibilityState={{ selected: reason === r }}
            onPress={() => setReason(r)}
            className={cn('min-h-[44px] justify-center rounded-xl border px-3', reason === r ? 'border-brand-primary bg-brand-light' : 'border-card-border')}
          >
            <Body className="text-[15px]">{t(`inbox.report.reason.${r}` as MessageKey)}</Body>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={note}
        onChangeText={setNote}
        maxLength={500}
        multiline
        placeholder={t('inbox.report.note')}
        placeholderTextColor={colors.ink.muted}
        accessibilityLabel={t('inbox.report.note')}
        style={{ minHeight: 70, color: colors.ink.DEFAULT, fontSize: 15, padding: 12, textAlignVertical: 'top' }}
        className="rounded-2xl bg-neutral-bg"
      />
      {error ? <Caption className="text-danger">{error}</Caption> : null}
      <View className="flex-row gap-3">
        <View className="flex-1"><Button label={t('inbox.cancel')} variant="secondary" fullWidth onPress={onClose} /></View>
        <View className="flex-1"><Button label={t('inbox.report.submit')} variant="primary" fullWidth loading={busy} onPress={() => onSubmit(reason, note)} /></View>
      </View>
    </Sheet>
  );
}
