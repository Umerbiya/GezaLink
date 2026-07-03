import { Bell, X } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Switch, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useListings } from '@/providers/listings-provider';
import { useSavedSearches } from '@/providers/saved-searches-provider';
import { trackEvent } from '@/lib/telemetry';
import { useThemeColors } from '@/theme/use-theme-colors';
import { describeFilters, type SearchFilters, suggestSearchName } from '@/types/search';

export interface SaveSearchSheetProps {
  filters: SearchFilters;
  onClose: () => void;
}

/** Bottom sheet to name a search and enable match notifications (project.md §4.6). */
export function SaveSearchSheet({ filters, onClose }: SaveSearchSheetProps) {
  const colors = useThemeColors();
  const { addSearch } = useSavedSearches();
  const { query } = useListings();
  const [name, setName] = useState(() => suggestSearchName(filters));
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const matchCount = query({ text: filters.text, types: filters.types }).length;

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Give your search a name.');
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      await addSearch(name.trim(), filters, notify);
      trackEvent({ name: 'search_saved' });
      onClose();
    } catch {
      setError('Could not save your search. Please try again.');
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View className="rounded-t-card bg-neutral-bg pb-8">
            <View className="items-center pt-3">
              <View className="h-1 w-10 rounded-full bg-card-border" />
            </View>
            <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
              <Heading level="h3">Save search</Heading>
              <IconButton
                accessibilityLabel="Close"
                onPress={onClose}
                icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
              />
            </View>

            <View className="gap-4 px-5 pt-1">
              <View className="rounded-field bg-brand-tint p-3">
                <Caption className="text-ink-secondary">Filters</Caption>
                <Body className="mt-0.5 text-[14px] font-semibold">{describeFilters(filters)}</Body>
                <Caption className="mt-1 text-brand-dark">
                  {matchCount} {matchCount === 1 ? 'property matches' : 'properties match'} right now
                </Caption>
              </View>

              <InputField label="Search name" value={name} onChangeText={setName} autoCapitalize="sentences" />

              <View className="flex-row items-center justify-between rounded-field border border-card-border bg-card-bg px-4 py-3">
                <View className="flex-1 flex-row items-center gap-2 pr-3">
                  <Bell size={17} color={colors.brand.primary} strokeWidth={2} />
                  <View className="flex-1">
                    <Body className="text-[14px] font-semibold">Notify me</Body>
                    <Caption className="mt-0.5">Get alerts when new matches are listed.</Caption>
                  </View>
                </View>
                <Switch
                  value={notify}
                  onValueChange={setNotify}
                  trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                  thumbColor={colors.white}
                />
              </View>

              {error ? <Caption className="text-danger">{error}</Caption> : null}

              <Button label="Save search" size="lg" loading={saving} onPress={handleSave} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}
