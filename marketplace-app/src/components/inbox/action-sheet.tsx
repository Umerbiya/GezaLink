import { Modal, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Body } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useTranslation } from '@/providers/locale-provider';

export interface SheetAction {
  key: string;
  label: string;
  destructive?: boolean;
  onPress: () => void;
}

/**
 * A bottom list of actions (message options, conversation options). One component for both platforms, because an Android alert holds at
 * most three buttons and a message can have four.
 */
export function ActionSheet({ visible, title, actions, onClose }: { visible: boolean; title?: string; actions: SheetAction[]; onClose: () => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityLabel={t('inbox.cancel')} className="flex-1 justify-end bg-black/40" onPress={onClose}>
        <Pressable className="rounded-t-3xl bg-card-bg px-4 pt-3" style={{ paddingBottom: Math.max(insets.bottom, 12) + 4 }} accessibilityViewIsModal>
          {title ? <Body className="px-2 pb-2 pt-1 font-semibold" numberOfLines={1}>{title}</Body> : null}
          {actions.map((a) => (
            <Pressable
              key={a.key}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                a.onPress();
              }}
              className="min-h-[48px] justify-center rounded-xl px-2"
              style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
            >
              <Body className={cn('text-[16px]', a.destructive && 'text-danger')}>{a.label}</Body>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={onClose} className="mt-1 min-h-[48px] items-center justify-center rounded-xl bg-neutral-bg">
            <Body className="font-semibold">{t('inbox.cancel')}</Body>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
