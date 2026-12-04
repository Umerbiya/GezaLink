import { X } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Modal, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { SlotPicker, emptyRow, type PickerRow } from '@/components/viewings/slot-picker';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Caption, Heading } from '@/components/ui/typography';
import { viewingErrorMessage } from '@/lib/viewing-errors';
import { slotFromPick, validateViewingSlots, VIEWING_LIMITS } from '@/lib/viewings';
import { useTranslation } from '@/providers/locale-provider';
import { requestViewing, type ViewingSlot } from '@/services/api/viewings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * "Request a viewing" (S5.3, spec `engagement.md` §3): one to three times and a note. The times are checked with the rule the server
 * applies (`validateViewingSlots`: 15 minutes to 3 hours, no overlap, at least two hours from now and at most thirty days ahead), so a slip is
 * caught before the round trip; the server is the authority and its reason is shown when it disagrees. The exact address stays hidden until
 * the lister confirms a time.
 */
export function ViewingRequestSheet({
  listingId,
  onClose,
  onSubmitted,
}: {
  listingId: string;
  onClose: () => void;
  onSubmitted: (viewingId: string) => void;
}) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const [rows, setRows] = useState<PickerRow[]>([emptyRow()]);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);

  const slots = rows.map((r) => slotFromPick(r.day, r.time));
  const complete = slots.every((s) => s !== null);

  const submit = async () => {
    if (submitting) return;
    if (!complete) return setProblem(viewingErrorMessage({ message: 'viewing_slots_invalid' }, t));
    const real = slots as ViewingSlot[];
    const bad = validateViewingSlots(real, new Date());
    if (bad) return setProblem(viewingErrorMessage({ message: bad }, t));
    setProblem(undefined);
    setSubmitting(true);
    try {
      const { viewing } = await requestViewing({ listingId, slots: real, note: note.trim() || null });
      Alert.alert(t('viewing.composer.sent'));
      onSubmitted(viewing.id);
    } catch (err) {
      setProblem(viewingErrorMessage(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 justify-end bg-black/40">
          <View className="max-h-[92%] rounded-t-card bg-neutral-bg pb-8">
            <View className="items-center pt-3">
              <View className="h-1 w-10 rounded-full bg-card-border" />
            </View>
            <View className="flex-row items-center justify-between px-5 pb-1 pt-3">
              <Heading level="h3">{t('viewing.composer.title')}</Heading>
              <IconButton accessibilityLabel={t('viewing.composer.close')} onPress={onClose} icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />} />
            </View>

            <FormScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, gap: 20 }}>
              <Caption className="text-ink-muted">{t('viewing.composer.intro')}</Caption>
              <SlotPicker rows={rows} onChange={setRows} />
              <InputField label={t('viewing.composer.note')} value={note} maxLength={VIEWING_LIMITS.noteMax} onChangeText={setNote} multiline />
              <Caption className="text-ink-muted">{t('viewing.composer.safety')}</Caption>
              {problem ? <Caption className="text-danger">{problem}</Caption> : null}
              <Button label={t('viewing.composer.submit')} size="lg" loading={submitting} disabled={!complete} onPress={submit} />
            </FormScrollView>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
