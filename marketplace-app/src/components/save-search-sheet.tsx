import { Bell, Search, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Switch, View } from 'react-native';

import {
  emptyFindMeFields,
  FindMeFields,
  findMeInputFrom,
  type FindMeFieldsState,
} from '@/components/find-me-sheet';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useListings } from '@/providers/listings-provider';
import { useSavedSearches } from '@/providers/saved-searches-provider';
import { submitFindMeRequest } from '@/services/find-me';
import { trackEvent } from '@/lib/telemetry';
import { useThemeColors } from '@/theme/use-theme-colors';
import { describeFilters, type SearchFilters, suggestSearchName } from '@/types/search';

export interface SaveSearchSheetProps {
  filters: SearchFilters;
  onClose: () => void;
}

/**
 * Bottom sheet to name a search, enable match notifications (project.md §4.6), and
 * — since Phase 4 — optionally ask the team to go and FIND a match.
 *
 * The two are deliberately different promises, which is why "find it for me"
 * reveals a form rather than being a second switch: "notify me" needs nothing but
 * the filters, while a brief the call center can act on also needs a way to reach
 * the customer, when they need to move, and how many people — none of which is a
 * search filter. Extending this sheet rather than adding a screen is the first
 * audit's C3.3 instruction.
 */
export function SaveSearchSheet({ filters, onClose }: SaveSearchSheetProps) {
  const colors = useThemeColors();
  const { addSearch } = useSavedSearches();
  const { query } = useListings();
  const [name, setName] = useState(() => suggestSearchName(filters));
  const [notify, setNotify] = useState(true);
  const [findMe, setFindMe] = useState(false);
  // Shared with the saved-searches list's sheet, so the fields and the
  // required-contact rule are defined once (components/find-me-sheet.tsx).
  const [findMeFields, setFindMeFields] = useState<FindMeFieldsState>(emptyFindMeFields);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const matchCount = query(filters).length;

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Give your search a name.');
      return;
    }
    if (findMe && !findMeFields.contact.trim()) {
      setError('Add a phone number so our team can reach you.');
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      const saved = await addSearch(name.trim(), filters, notify);
      trackEvent({ name: 'search_saved' });

      if (findMe) {
        // Submitted AFTER the save so the brief can cite the saved search it came
        // from. A failure here must not undo the save — the search is genuinely
        // saved, so the honest outcome is "saved, but the request didn't send",
        // not a rollback that loses both.
        const res = await submitFindMeRequest(filters, {
          ...findMeInputFrom(findMeFields, typeof saved?.id === 'string' ? saved.id : undefined),
          name: name.trim(),
        });
        if (!res.ok) {
          setError(`Search saved, but we couldn't send your request. ${res.error ?? ''}`.trim());
          setSaving(false);
          return;
        }
        trackEvent({ name: 'find_me_requested' });
      }
      onClose();
    } catch {
      setError('Could not save your search. Please try again.');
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
            <Heading level="h3">Save search</Heading>
            <IconButton
              accessibilityLabel="Close"
              onPress={onClose}
              icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
            />
          </View>

          <FormScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, gap: 16 }}>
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

            <View className="rounded-field border border-card-border bg-card-bg px-4 py-3">
              <View className="flex-row items-center justify-between">
                <View className="flex-1 flex-row items-center gap-2 pr-3">
                  <Search size={17} color={colors.brand.primary} strokeWidth={2} />
                  <View className="flex-1">
                    <Body className="text-[14px] font-semibold">Have us find it</Body>
                    <Caption className="mt-0.5">
                      Our team searches for a match and calls you.
                    </Caption>
                  </View>
                </View>
                <Switch
                  value={findMe}
                  onValueChange={setFindMe}
                  trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                  thumbColor={colors.white}
                />
              </View>

              {findMe ? (
                <View className="mt-3">
                  <FindMeFields value={findMeFields} onChange={setFindMeFields} />
                </View>
              ) : null}
            </View>

            {error ? <Caption className="text-danger">{error}</Caption> : null}

            <Button
              label={findMe ? 'Save and request' : 'Save search'}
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
