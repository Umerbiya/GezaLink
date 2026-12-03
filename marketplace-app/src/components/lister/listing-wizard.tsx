import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AmenitiesStep, DetailsStep, LocationStep, PriceStep, PurposeStep } from '@/components/lister/wizard-steps';
import { PhotosStep } from '@/components/lister/photos-step';
import type { PlanChoice } from '@/components/lister/posting-fee';
import { RejectionNote, ReviewStep } from '@/components/lister/review-step';
import { Button } from '@/components/ui/button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { ScreenHeader } from '@/components/ui/screen-header';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { errorCode, listingErrorMessage } from '@/lib/listing-errors';
import {
  emptyValues,
  firstIncompleteStep,
  fromDetail,
  isAutosaveStatus,
  isEditableInWizard,
  toPayload,
  validateStep,
  WIZARD_STEPS,
  type FieldError,
  type WizardStep,
  type WizardValues,
} from '@/lib/listing-wizard';
import { useTranslation } from '@/providers/locale-provider';
import { fetchSubCities } from '@/services/api/geography-repo';
import {
  fetchMyListing,
  listListingMedia,
  saveDraft,
  submitListing,
  updateListing,
  type CheckReport,
  type ListingDetail,
  type ListingMedia,
  type SaveDraftInput,
} from '@/services/api/my-listings-repo';
import { fetchMyVerifications } from '@/services/api/verification-repo';
import type { MessageKey } from '@/i18n/messages';
import type { SubCityOption } from '@/types/listing-management';

/** The wizard's payload is typed `string` where the contract has enums; the server validates the values either way. */
const asInput = (payload: ReturnType<typeof toPayload>) => payload as unknown as Omit<SaveDraftInput, 'id'>;

/**
 * The 7-step listing wizard (S3.6), the app's twin of the web one (S3.5): purpose and type, location, details, amenities, photos
 * and video, price and availability, then review. A draft is created when the lister leaves the location step (the row needs a
 * sub-city) and saved on every step after; a live listing is saved with a button instead, because every save is a change buyers
 * can see, and a material one waits for a moderator. The submit is gated on a verified phone, which sends the lister to the
 * same OTP screen as sign-up (`/verify-phone`).
 */
export function ListingWizard({ listingId: initialId }: { listingId?: string }) {
  const router = useRouter();
  const { t } = useTranslation();

  const [values, setValues] = useState<WizardValues>(emptyValues);
  const [listingId, setListingId] = useState<string | null>(initialId ?? null);
  const [status, setStatus] = useState<string>('draft');
  const [detail, setDetail] = useState<ListingDetail | null>(null);
  const [media, setMedia] = useState<ListingMedia[]>([]);
  const [subCities, setSubCities] = useState<SubCityOption[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [errors, setErrors] = useState<Partial<Record<string, FieldError>>>({});
  const [loading, setLoading] = useState(Boolean(initialId));
  const [loadError, setLoadError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | undefined>();
  const [dirty, setDirty] = useState(false);
  const [phoneVerified, setPhoneVerified] = useState<boolean | null>(null);
  const [checksKey, setChecksKey] = useState(0);
  const [, setChecks] = useState<CheckReport | null>(null);
  // step 7's posting-fee line (S4.4): the plan the server reports and, when the lister has to pay, the duration they picked
  const [planChoice, setPlanChoice] = useState<PlanChoice | null>(null);
  const paying = planChoice?.plan.mode === 'payment';

  const step: WizardStep = WIZARD_STEPS[stepIndex] ?? 'purpose';
  const autosave = isAutosaveStatus(status);
  const images = useMemo(() => media.filter((m) => m.media_type === 'image'), [media]);
  const photoCount = images.length;

  // ── Load ────────────────────────────────────────────────────────────────────
  useEffect(() => {
    let active = true;
    void fetchSubCities().then((rows) => active && setSubCities(rows)).catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!initialId) return;
    let active = true;
    void (async () => {
      try {
        const [d, m] = await Promise.all([fetchMyListing(initialId), listListingMedia(initialId)]);
        if (!active) return;
        setDetail(d);
        setStatus(d.status);
        setValues(fromDetail(d));
        setMedia(m);
      } catch (err) {
        if (active) setLoadError(listingErrorMessage(err, t));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // `t` changes with the language only; the listing is loaded once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId]);

  const set = useCallback(<K extends keyof WizardValues>(key: K, value: WizardValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setDirty(true);
    setMessage(undefined);
    setErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key as string];
      return next;
    });
  }, []);

  // ── Saving ──────────────────────────────────────────────────────────────────
  const remember = (d: ListingDetail) => {
    setDetail(d);
    setStatus(d.status);
    setListingId(d.id);
  };

  /** Save what `forStep` owns. A draft or rejected listing only; a live one is saved by `saveLive`. */
  const persist = useCallback(
    async (forStep: WizardStep): Promise<void> => {
      if (!autosave) return;
      if (!listingId) {
        // The row cannot exist without a purpose, a type and a sub-city: the draft starts when the location step is left.
        if (forStep !== 'location') return;
        remember(await saveDraft({ ...toPayload(values, 'purpose'), ...toPayload(values, 'location') } as unknown as SaveDraftInput));
        setDirty(false);
        return;
      }
      const payload = toPayload(values, forStep);
      if (Object.keys(payload).length === 0) return;
      remember(await saveDraft({ id: listingId, ...asInput(payload) }));
      setDirty(false);
    },
    [autosave, listingId, values],
  );

  const saveLive = async () => {
    if (!listingId) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const saved = await updateListing(listingId, asInput(toPayload(values)));
      remember(saved);
      setDirty(false);
      setMessage({ tone: 'info', text: saved.pending_revision ? t('wizard.review.revisionSent') : t('wizard.nav.changesSaved') });
    } catch (err) {
      setMessage({ tone: 'error', text: listingErrorMessage(err, t) });
    } finally {
      setBusy(false);
    }
  };

  // ── Navigation ──────────────────────────────────────────────────────────────
  const goTo = (target: WizardStep) => {
    setStepIndex(WIZARD_STEPS.indexOf(target));
    setMessage(undefined);
  };

  const verifyPhone = () => router.push('/verify-phone');

  // The phone gate is read when the review step is entered, and again when the lister comes back from the OTP screen.
  const reviewing = step === 'review';
  useFocusEffect(
    useCallback(() => {
      if (!reviewing || !autosave) return;
      let active = true;
      void fetchMyVerifications()
        .then((v) => active && setPhoneVerified(v.phone_verified))
        .catch(() => active && setPhoneVerified(null));
      return () => {
        active = false;
      };
    }, [reviewing, autosave]),
  );

  const next = async () => {
    if (step === 'review') return submit();
    const found = validateStep(step, values, { photoCount });
    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }
    setErrors({});
    setBusy(true);
    setMessage(undefined);
    try {
      await persist(step);
      setStepIndex((i) => Math.min(i + 1, WIZARD_STEPS.length - 1));
    } catch (err) {
      setMessage({ tone: 'error', text: listingErrorMessage(err, t) });
    } finally {
      setBusy(false);
    }
  };

  const back = async () => {
    setErrors({});
    setMessage(undefined);
    // Going back keeps what was typed; a failed save must not trap the lister on a step.
    await persist(step).catch(() => undefined);
    setStepIndex((i) => Math.max(i - 1, 0));
  };

  const submit = async () => {
    if (!listingId) return;
    const incomplete = firstIncompleteStep(values, photoCount);
    if (incomplete) {
      setErrors(validateStep(incomplete, values, { photoCount }));
      goTo(incomplete);
      return;
    }
    if (!autosave) return saveLive();
    setBusy(true);
    setMessage(undefined);
    try {
      remember(await saveDraft({ id: listingId, ...asInput(toPayload(values)) }));
      const result = await submitListing(listingId, paying ? planChoice?.duration : null);
      // billing on and nothing in stock: the listing waits for payment, and the next screen says how to pay
      if (result.order) {
        router.replace({ pathname: '/orders/[id]', params: { id: result.order.id } });
        return;
      }
      Alert.alert(result.status === 'active' ? t('lister.wentLive') : t('lister.submittedForReview'));
      router.replace('/my-listings');
    } catch (err) {
      const code = errorCode(err);
      if (code === 'phone_not_verified') setPhoneVerified(false);
      if (code === 'incomplete_listing') setChecksKey((k) => k + 1);
      setMessage({ tone: 'error', text: listingErrorMessage(err, t) });
    } finally {
      setBusy(false);
    }
  };

  /** Leave: a draft keeps what was typed on this step; unsaved changes to a live listing are asked about. */
  const exit = useCallback(async () => {
    if (dirty && autosave && listingId) await persist(step).catch(() => undefined);
    if (dirty && !autosave) {
      Alert.alert(t('wizard.leaveTitle'), undefined, [
        { text: t('wizard.stay'), style: 'cancel' },
        { text: t('wizard.leave'), style: 'destructive', onPress: () => router.back() },
      ]);
      return;
    }
    router.back();
  }, [autosave, dirty, listingId, persist, router, step, t]);

  const exitRef = useRef(exit);
  useEffect(() => {
    exitRef.current = exit;
  }, [exit]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      void exitRef.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  // ── Render ──────────────────────────────────────────────────────────────────
  const title = initialId ? t('wizard.editTitle') : t('wizard.title');
  const subCityLabel = (() => {
    const s = subCities.find((x) => x.id === values.sub_city_id);
    return s ? `${s.subcityName}, ${s.cityName}` : '';
  })();

  if (loading || loadError || (initialId && !isEditableInWizard(status))) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
        <ScreenHeader title={title} onBack={() => router.back()} />
        <View className="flex-1 items-center justify-center gap-3 px-8">
          {loading ? <ActivityIndicator /> : <Body className="text-center">{loadError ?? t('wizard.notEditable')}</Body>}
        </View>
      </SafeAreaView>
    );
  }

  const stepProps = { values, errors, set };
  const last = step === 'review';
  const primaryLabel = last
    ? autosave ? (paying ? t('posting.continue') : status === 'rejected' ? t('wizard.review.resubmit') : t('wizard.review.submit')) : t('wizard.nav.saveChanges')
    : t('wizard.nav.continue');

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader
        title={title}
        subtitle={`${t('wizard.stepOf', { step: stepIndex + 1, count: WIZARD_STEPS.length })} · ${t(`wizard.step.${step}` as MessageKey)}`}
        onBack={() => void exit()}
      />
      <View className="flex-row gap-1 px-5 pb-1 pt-3" accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: WIZARD_STEPS.length, now: stepIndex + 1 }}>
        {WIZARD_STEPS.map((s, i) => (
          <View key={s} className={cn('h-1 flex-1 rounded-full', i <= stepIndex ? 'bg-brand-primary' : 'bg-card-border')} />
        ))}
      </View>

      <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 24 }}>
        {step !== 'review' && autosave && status === 'rejected' && detail?.rejection_reason ? <RejectionNote stored={detail.rejection_reason} /> : null}
        {!autosave && step !== 'review' && detail?.pending_revision ? <Caption>{t('wizard.review.revisionSent')}</Caption> : null}

        {step === 'purpose' ? <PurposeStep {...stepProps} /> : null}
        {step === 'location' ? <LocationStep {...stepProps} subCities={subCities} /> : null}
        {step === 'details' ? <DetailsStep {...stepProps} /> : null}
        {step === 'amenities' ? <AmenitiesStep {...stepProps} /> : null}
        {step === 'photos' ? (
          <PhotosStep
            listingId={listingId}
            media={media}
            onMediaChange={setMedia}
            photoError={errors.photos ? t('wizard.error.photosFew', { min: 3 }) : undefined}
          />
        ) : null}
        {step === 'price' ? <PriceStep {...stepProps} /> : null}
        {step === 'review' && listingId ? (
          <ReviewStep
            listingId={listingId}
            values={values}
            autosave={autosave}
            photoCount={photoCount}
            subCityLabel={subCityLabel}
            phoneVerified={phoneVerified}
            refreshKey={checksKey}
            rejection={detail?.rejection_reason ?? null}
            onGoToStep={(s) => { setErrors(validateStep(s, values, { photoCount })); goTo(s); }}
            onChecks={setChecks}
            onPlan={setPlanChoice}
            onVerifyPhone={verifyPhone}
          />
        ) : null}

        {message ? (
          <View className={cn('rounded-field border px-4 py-3', message.tone === 'error' ? 'border-danger bg-danger-bg' : 'border-brand-primary bg-brand-tint')}>
            <Caption className={message.tone === 'error' ? 'text-danger' : 'text-brand-dark'}>{message.text}</Caption>
          </View>
        ) : null}
      </FormScrollView>

      <StickyFormFooter className="flex-row gap-3 border-t border-card-border bg-neutral-bg px-5 pt-3">
        {stepIndex > 0 ? <Button label={t('wizard.nav.back')} variant="secondary" onPress={() => void back()} disabled={busy} /> : null}
        <View className="flex-1">
          <Button
            label={busy ? t('wizard.nav.saving') : primaryLabel}
            onPress={() => void next()}
            loading={busy}
            disabled={busy || (last && autosave && (phoneVerified === false || (paying && planChoice?.duration == null)))}
            fullWidth
          />
        </View>
      </StickyFormFooter>
    </SafeAreaView>
  );
}
