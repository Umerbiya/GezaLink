import { AlertTriangle, CheckCircle2, CircleAlert } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { Section } from '@/components/lister/form-bits';
import { PostingFeeSection, type PlanChoice } from '@/components/lister/posting-fee';
import { Button } from '@/components/ui/button';
import { Body, Caption } from '@/components/ui/typography';
import { checkMessage, missingFields, type CheckRow } from '@/lib/check-messages';
import { formatAmount } from '@/lib/format';
import { stepForField, type WizardStep, type WizardValues } from '@/lib/listing-wizard';
import { parseRejection } from '@/lib/listing-status';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { previewChecks, type CheckReport } from '@/services/api/my-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** The note a moderator left when they asked for changes, in the lister's language. */
export function RejectionNote({ stored }: { stored: string | null }) {
  const { t } = useTranslation();
  const parsed = parseRejection(stored);
  if (!parsed) return null;
  const known = `lister.reason.${parsed.code}` as MessageKey;
  const label = t(known);
  return (
    <View className="gap-1 rounded-card border border-danger bg-danger-bg p-4">
      <Body className="font-semibold text-danger">{t('wizard.review.rejectedNoteTitle')}</Body>
      <Caption className="text-danger">{label === known ? parsed.code : label}</Caption>
      {parsed.note ? <Caption className="text-ink-secondary">{t('wizard.review.rejectionNote')}: {parsed.note}</Caption> : null}
    </View>
  );
}

/**
 * The review step's live results: the six automated checks as the service would run them right now, stored nowhere
 * (`listings.previewChecks`). The lister reads what the moderator will, and each missing field points back to its step.
 */
function Checks({ listingId, refreshKey, onResult, onGoToStep }: {
  listingId: string;
  refreshKey: number;
  onResult: (report: CheckReport | null) => void;
  onGoToStep: (step: WizardStep) => void;
}) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const [state, setState] = useState<'running' | 'done' | 'failed'>('running');
  const [report, setReport] = useState<CheckReport | null>(null);

  const run = useCallback(async () => {
    setState('running');
    try {
      const next = await previewChecks(listingId);
      setReport(next);
      setState('done');
      onResult(next);
    } catch {
      setState('failed');
      onResult(null);
    }
  }, [listingId, onResult]);

  // The checks run when the step is entered and again on request: a fetch whose result is state, which is what an effect is for.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void run();
  }, [run, refreshKey]);

  const missingLabel = (field: string): string => {
    const key = `wizard.review.missing.${field}` as MessageKey;
    const label = t(key);
    return label === key ? field : label;
  };

  const icon = (status: CheckRow['status']) =>
    status === 'pass' ? <CheckCircle2 size={20} color={colors.brand.primary} strokeWidth={2} />
      : status === 'warn' ? <AlertTriangle size={20} color={colors.gold} strokeWidth={2} />
        : <CircleAlert size={20} color={colors.danger} strokeWidth={2} />;

  return (
    <Section title={t('wizard.review.checksTitle')} hint={t('wizard.review.checksHint')}>
      {state === 'running' ? (
        <View className="flex-row items-center gap-2">
          <ActivityIndicator color={colors.brand.primary} />
          <Caption>{t('wizard.review.running')}</Caption>
        </View>
      ) : null}
      {state === 'failed' ? <Caption className="text-danger">{t('wizard.review.checksFailed')}</Caption> : null}
      {state === 'done' && report ? (
        <View className="gap-3">
          {report.results.map((r) => {
            const row = r as CheckRow;
            const { key, params } = checkMessage(row, missingLabel);
            const body = t(key, params);
            const steps = [...new Set(missingFields(row).map(stepForField))];
            return (
              <View key={r.check} className="flex-row gap-3">
                <View className="pt-0.5">{icon(row.status)}</View>
                <View className="flex-1 gap-0.5">
                  <Body className="text-[14px] font-semibold">
                    {t(`wizard.review.check.${r.check}` as MessageKey)}
                    <Caption className="font-normal text-ink-muted">  {t(`wizard.review.status.${r.status}` as MessageKey)}</Caption>
                  </Body>
                  <Caption>{body === key ? t(`wizard.review.status.${r.status}` as MessageKey) : body}</Caption>
                  {steps.length > 0 ? (
                    <View className="mt-1 flex-row gap-3">
                      {steps.map((step) => (
                        <Pressable key={step} accessibilityRole="button" onPress={() => onGoToStep(step)} hitSlop={8}>
                          <Caption className="font-semibold text-brand-primary">{t('wizard.review.fix')}: {t(`wizard.step.${step}` as MessageKey)}</Caption>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
      <Button label={t('wizard.review.rerun')} variant="ghost" onPress={() => void run()} disabled={state === 'running'} />
    </Section>
  );
}

/** Step 7: a summary, the automated checks, and (for a live listing) what a save will do. */
export function ReviewStep({
  listingId,
  values,
  autosave,
  photoCount,
  subCityLabel,
  phoneVerified,
  refreshKey,
  rejection,
  onGoToStep,
  onChecks,
  onPlan,
  onVerifyPhone,
}: {
  listingId: string;
  values: WizardValues;
  /** A draft or rejected listing is submitted; any other editable status is saved with a button and takes its changes live or to review. */
  autosave: boolean;
  photoCount: number;
  subCityLabel: string;
  phoneVerified: boolean | null;
  refreshKey: number;
  rejection: string | null;
  onGoToStep: (step: WizardStep) => void;
  onChecks: (report: CheckReport | null) => void;
  /** The posting-fee plan for this listing, and the duration picked when the lister has to pay (S4.4). */
  onPlan: (choice: PlanChoice | null) => void;
  onVerifyPhone: () => void;
}) {
  const { t } = useTranslation();
  const rows: { label: string; value: string; step: WizardStep }[] = [
    { label: t('wizard.field.title'), value: values.title.trim() || t('lister.untitled'), step: 'details' },
    {
      label: values.purpose === 'sale' ? t('wizard.field.priceSale') : t('wizard.field.priceRent'),
      value: values.price.trim() ? `${formatAmount(values.price)} ETB` : '—',
      step: 'price',
    },
    { label: t('wizard.field.subCity'), value: subCityLabel || '—', step: 'location' },
    { label: t('wizard.step.photos'), value: String(photoCount), step: 'photos' },
  ];

  return (
    <View className="gap-4">
      {autosave && rejection ? <RejectionNote stored={rejection} /> : null}

      <Section title={t('wizard.review.summary')}>
        <View className="gap-3">
          {rows.map((r) => (
            <View key={r.step} className="flex-row items-center justify-between gap-3">
              <View className="flex-1">
                <Caption>{r.label}</Caption>
                <Body className="text-[15px] font-medium" numberOfLines={2}>{r.value}</Body>
              </View>
              <Pressable accessibilityRole="button" onPress={() => onGoToStep(r.step)} hitSlop={8}>
                <Caption className="font-semibold text-brand-primary">{t('wizard.review.edit')}</Caption>
              </Pressable>
            </View>
          ))}
        </View>
      </Section>

      {autosave ? (
        <>
          <Checks listingId={listingId} refreshKey={refreshKey} onResult={onChecks} onGoToStep={onGoToStep} />
          <PostingFeeSection listingId={listingId} refreshKey={refreshKey} onChange={onPlan} />
          {phoneVerified === false ? (
            <View className="gap-2 rounded-card border border-gold bg-gold-bg p-4">
              <Body className="font-semibold">{t('wizard.review.phoneTitle')}</Body>
              <Caption>{t('wizard.review.phoneBody')}</Caption>
              <Button label={t('wizard.review.verifyPhone')} onPress={onVerifyPhone} />
            </View>
          ) : (
            <Caption>{t('wizard.review.submitHint')}</Caption>
          )}
        </>
      ) : (
        <View className="rounded-card border border-card-border bg-card-bg p-4">
          <Caption>{t('wizard.review.liveNote')}</Caption>
        </View>
      )}
    </View>
  );
}
