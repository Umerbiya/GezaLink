import { Search, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { trackEvent } from '@/lib/telemetry';
import { useTranslation } from '@/providers/locale-provider';
import { submitFindMeRequest } from '@/services/find-me';
import { useThemeColors } from '@/theme/use-theme-colors';
import { describeFilters, type SearchFilters } from '@/types/search';

/**
 * Find-Me-Property, mobile (Phase 4 of
 * doc/crm_domain_architecture_third_order_review_sep23.md §10 / §17).
 *
 * Two entry points share these fields, which is why they live here rather than in
 * either screen: the save-search sheet (asking at the moment a search is saved) and
 * the saved-searches list (asking about a search saved earlier). Duplicating three
 * inputs across both would be two places for the required-contact rule to drift.
 *
 * WHY THESE THREE FIELDS AND NOT A CHECKBOX: none of them is a search filter, so
 * none can be read off the saved search. The contact is how the call center rings
 * back — the one required field, because a brief nobody can reach is unworkable —
 * and occupancy plus the customer's own words are what the agent qualifies against.
 */
export interface FindMeFieldsState {
  contact: string;
  occupants: string;
  notes: string;
}

export const emptyFindMeFields = (): FindMeFieldsState => ({ contact: '', occupants: '', notes: '' });

export function FindMeFields({
  value,
  onChange,
}: {
  value: FindMeFieldsState;
  onChange: (next: FindMeFieldsState) => void;
}) {
  const { t } = useTranslation();
  return (
    <View className="gap-3">
      <InputField
        label={t('findMe.contact')}
        value={value.contact}
        onChangeText={(contact) => onChange({ ...value, contact })}
        keyboardType="phone-pad"
      />
      <InputField
        label={t('findMe.occupants')}
        value={value.occupants}
        onChangeText={(v) => onChange({ ...value, occupants: v.replace(/[^0-9]/g, '') })}
        keyboardType="number-pad"
      />
      <InputField
        label={t('findMe.notes')}
        value={value.notes}
        onChangeText={(notes) => onChange({ ...value, notes })}
      />
      <Caption className="text-ink-secondary">{t('findMe.notesHint')}</Caption>
    </View>
  );
}

/** Turn the raw field strings into the service's input shape. */
export function findMeInputFrom(fields: FindMeFieldsState, savedSearchId?: string) {
  return {
    contact: fields.contact.trim(),
    occupantCount: fields.occupants ? Number(fields.occupants) : undefined,
    notes: fields.notes.trim() || undefined,
    savedSearchId,
  };
}

/** Standalone sheet, for asking about a search that was saved earlier. */
export function FindMeSheet({
  filters,
  savedSearchId,
  onClose,
}: {
  filters: SearchFilters;
  savedSearchId?: string;
  onClose: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const [fields, setFields] = useState(emptyFindMeFields);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const send = async () => {
    if (!fields.contact.trim()) {
      setError(t('findMe.contactRequired'));
      return;
    }
    setSending(true);
    setError(undefined);
    const res = await submitFindMeRequest(filters, findMeInputFrom(fields, savedSearchId));
    if (!res.ok) {
      setError(res.error ?? t('findMe.failed'));
      setSending(false);
      return;
    }
    trackEvent({ name: 'find_me_requested' });
    setDone(true);
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <View className="max-h-[92%] rounded-t-card bg-neutral-bg pb-8">
          <View className="items-center pt-3">
            <View className="h-1 w-10 rounded-full bg-card-border" />
          </View>
          <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
            <Heading level="h3">{t('findMe.title')}</Heading>
            <IconButton
              accessibilityLabel={t('findMe.close')}
              onPress={onClose}
              icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
            />
          </View>

          <FormScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, gap: 16 }}>
            {done ? (
              <View className="items-center gap-2 py-8">
                <Search size={28} color={colors.brand.primary} strokeWidth={2} />
                <Body className="text-[15px] font-semibold">{t('findMe.successTitle')}</Body>
                <Caption className="text-center">{t('findMe.successBody')}</Caption>
                <Button label={t('findMe.done')} size="lg" onPress={onClose} />
              </View>
            ) : (
              <>
                <View className="rounded-field bg-brand-tint p-3">
                  <Caption className="text-ink-secondary">{t('findMe.searching')}</Caption>
                  <Body className="mt-0.5 text-[14px] font-semibold">{describeFilters(filters)}</Body>
                </View>

                <FindMeFields value={fields} onChange={setFields} />

                {error ? <Caption className="text-danger">{error}</Caption> : null}

                <Button label={t('findMe.submit')} size="lg" loading={sending} onPress={send} />
              </>
            )}
          </FormScrollView>
        </View>
      </View>
    </Modal>
  );
}
