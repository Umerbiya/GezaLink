import { Check, X } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Modal, Pressable, TextInput, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import type { MessageKey } from '@/i18n/messages';
import { cn } from '@/lib/cn';
import { useTranslation } from '@/providers/locale-provider';
import { reportListing } from '@/services/report';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * Common issues a tenant can flag. `value` is persisted verbatim in
 * `listing_reports.reasons` and rendered as a badge in the admin portal, so keep
 * these keys stable. `other` pairs with the free-text description field.
 */
const REPORT_REASONS: { value: string; labelKey: MessageKey }[] = [
  { value: 'inaccurate_details', labelKey: 'listing.reportReasonInaccurate' },
  { value: 'already_unavailable', labelKey: 'listing.reportReasonUnavailable' },
  { value: 'suspected_fraud', labelKey: 'listing.reportReasonFraud' },
  { value: 'wrong_price', labelKey: 'listing.reportReasonPrice' },
  { value: 'wrong_location', labelKey: 'listing.reportReasonLocation' },
  { value: 'duplicate', labelKey: 'listing.reportReasonDuplicate' },
  { value: 'offensive_content', labelKey: 'listing.reportReasonOffensive' },
  { value: 'other', labelKey: 'listing.reportReasonOther' },
];

function CheckRow({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onToggle}
      className="flex-row items-center gap-3 py-2.5"
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      <View
        className={cn(
          'h-6 w-6 items-center justify-center rounded-md border',
          checked ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
        )}
      >
        {checked ? <Check size={16} color={colors.white} strokeWidth={2.5} /> : null}
      </View>
      <Body className="flex-1">{label}</Body>
    </Pressable>
  );
}

export interface ReportSheetProps {
  listingId: string;
  onClose: () => void;
}

/** Bottom-sheet report form: pick common issues and/or describe the problem. */
export function ReportSheet({ listingId, onClose }: ReportSheetProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const [selected, setSelected] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const toggle = (value: string) => {
    setError(undefined);
    setSelected((prev) => (prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]));
  };

  const otherSelected = selected.includes('other');

  const submit = async () => {
    const trimmed = note.trim();
    if (selected.length === 0 && !trimmed) {
      setError(t('listing.reportValidation'));
      return;
    }
    setSubmitting(true);
    setError(undefined);
    try {
      await reportListing(listingId, selected, trimmed || undefined);
      onClose();
      Alert.alert(t('listing.reportThanksTitle'), t('listing.reportThanksBody'));
    } catch {
      setSubmitting(false);
      Alert.alert(t('listing.reportErrorTitle'), t('listing.reportErrorBody'));
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <View className="max-h-[88%] rounded-t-card bg-neutral-bg pb-8">
          <View className="items-center pt-3">
            <View className="h-1 w-10 rounded-full bg-card-border" />
          </View>
          <View className="flex-row items-center justify-between px-5 pb-1 pt-3">
            <Heading level="h3">{t('listing.reportSheetTitle')}</Heading>
            <IconButton
              accessibilityLabel={t('common.cancel')}
              onPress={onClose}
              icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
            />
          </View>

          <FormScrollView
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}
          >
            <Caption className="text-ink-secondary">{t('listing.reportSheetSubtitle')}</Caption>

            <View className="mt-3">
              {REPORT_REASONS.map((r) => (
                <CheckRow
                  key={r.value}
                  label={t(r.labelKey)}
                  checked={selected.includes(r.value)}
                  onToggle={() => toggle(r.value)}
                />
              ))}
            </View>

            <TextInput
              value={note}
              onChangeText={(v) => {
                setNote(v);
                if (error) setError(undefined);
              }}
              placeholder={t('listing.reportOtherPlaceholder')}
              placeholderTextColor={colors.ink.muted}
              multiline
              autoFocus={otherSelected}
              autoCapitalize="sentences"
              className="mt-2 min-h-[92px] rounded-field border border-card-border bg-card-bg px-3.5 py-3 text-[15px] text-ink"
              style={{ textAlignVertical: 'top', color: colors.ink.DEFAULT }}
            />

            {error ? (
              <View className="mt-3 rounded-field border border-danger bg-danger-bg px-4 py-3">
                <Caption className="text-danger">{error}</Caption>
              </View>
            ) : null}

            <Button
              label={submitting ? t('listing.reportSubmitting') : t('listing.reportSubmit')}
              variant="primary"
              size="lg"
              fullWidth
              loading={submitting}
              onPress={submit}
              className="mt-5"
            />
          </FormScrollView>
        </View>
      </View>
    </Modal>
  );
}
