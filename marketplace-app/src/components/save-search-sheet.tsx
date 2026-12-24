import { savedSearchAlerts } from '@Gezalink/api-client';
import { Bell, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useTranslation } from '@/providers/locale-provider';
import { useMatchCount } from '@/hooks/use-listing-feed';
import { useSavedSearches } from '@/providers/saved-searches-provider';
import { trackEvent } from '@/lib/telemetry';
import { useThemeColors } from '@/theme/use-theme-colors';
import { describeFilters, type AlertFrequency, type SearchFilters, suggestSearchName } from '@/types/search';

export interface SaveSearchSheetProps {
  filters: SearchFilters;
  onClose: () => void;
}

/**
 * Bottom sheet to name a search and enable match notifications (project.md §4.6). The "have us find it"
 * option was hidden in v2 S1.1 along with the rest of the find-me flow.
 */
export function SaveSearchSheet({ filters, onClose }: SaveSearchSheetProps) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { addSearch } = useSavedSearches();
  const [name, setName] = useState(() => suggestSearchName(filters, t));
  const [frequency, setFrequency] = useState<AlertFrequency>(savedSearchAlerts.DEFAULT_ALERT_FREQUENCY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const matchCount = useMatchCount(filters);

  const handleSave = async () => {
    if (!name.trim()) {
      setError(t('saveSearch.nameRequired'));
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      await addSearch(name.trim(), filters, frequency);
      trackEvent({ name: 'search_saved' });

      onClose();
    } catch {
      setError(t('saveSearch.failed'));
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <View className="max-h-[92%] rounded-t-card bg-neutral-bg pb-8">
          <View className="items-center pt-3">
            <View className="h-1 w-10 rounded-full bg-card-border" />
          </View>
          <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
            <Heading level="h3">{t('saveSearch.title')}</Heading>
            <IconButton
              accessibilityLabel={t('common.close')}
              onPress={onClose}
              icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
            />
          </View>

          <FormScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, gap: 16 }}>
            <View className="rounded-field bg-brand-tint p-3">
              <Caption className="text-ink-secondary">{t('filters.title')}</Caption>
              <Body className="mt-0.5 text-[14px] font-semibold">{describeFilters(filters, t)}</Body>
              <Caption className="mt-1 text-brand-dark">
                {t(matchCount === '1' ? 'saveSearch.matchOne' : 'saveSearch.matchMany', { count: matchCount ?? '…' })}
              </Caption>
            </View>

            <InputField label={t('saveSearch.name')} value={name} onChangeText={setName} autoCapitalize="sentences" />

            <View className="gap-2 rounded-field border border-card-border bg-card-bg px-4 py-3">
              <View className="flex-row items-center gap-2">
                <Bell size={17} color={colors.brand.primary} strokeWidth={2} />
                <View className="flex-1">
                  <Body className="text-[14px] font-semibold">{t('savedSearches.frequency')}</Body>
                  <Caption className="mt-0.5">{t('savedSearches.frequencyHint')}</Caption>
                </View>
              </View>
              <View className="flex-row gap-2" accessibilityRole="radiogroup">
                {savedSearchAlerts.ALERT_FREQUENCIES.map((f) => {
                  const on = frequency === f;
                  return (
                    <Pressable
                      key={f}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      onPress={() => setFrequency(f)}
                      className={cn('h-9 flex-1 items-center justify-center rounded-pill border', on ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg')}
                    >
                      <Caption className={cn(on && 'font-semibold text-brand-primary')}>{t(`savedSearches.frequency.${f}`)}</Caption>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {error ? <Caption className="text-danger">{error}</Caption> : null}

            <Button
              label={t('saveSearch.title')}
              size="lg"
              loading={saving}
              onPress={handleSave}
            />
          </FormScrollView>
        </View>
      </View>
    </Modal>
  );
}
