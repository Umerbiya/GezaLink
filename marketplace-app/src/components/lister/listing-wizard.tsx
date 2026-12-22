import { ArrowLeft, Send } from 'lucide-react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AmenitiesStep, BasicSection, DescriptionSection, emptyExtras, type Extras, FeaturesSection, joinNames, LocationStep, NeighborhoodSection, splitNames } from '@/components/lister/wizard-steps';
import { PhotosStep } from '@/components/lister/photos-step';
import type { PlanChoice } from '@/components/lister/posting-fee';
import { RejectionNote, ReviewStep } from '@/components/lister/review-step';
import { Button } from '@/components/ui/button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { IconButton } from '@/components/ui/icon-button';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { errorCode, listingErrorMessage } from '@/lib/listing-errors';
import {
  emptyValues,
  fromDetail,
  isAutosaveStatus,
  isEditableInWizard,
  LIMITS,
  toPayload,
  validateStep,
  WIZARD_STEPS,
  type FieldError,
  type WizardValues,
} from '@/lib/listing-wizard';
import { fieldLabelKey } from '@/lib/wizard-copy';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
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
import type { SubCityOption } from '@/types/listing-management';

/** The old form's header: a bordered bar with a back button, a small caption and the title. */
function FormHeader({ title, caption, onBack }: { title: string; caption: string; onBack: () => void }) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  return (
    <View className="flex-row items-center gap-3 border-b border-card-border bg-card-bg px-4 py-3">
      <IconButton accessibilityLabel={t('common.back')} onPress={onBack} icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />} />
      <View className="flex-1">
        <Caption className="text-[10px] font-bold uppercase tracking-widest text-brand-primary">{caption}</Caption>
        <Heading level="h3">{title}</Heading>
      </View>
    </View>
  );
}

/** The wizard's payload is typed `string` where the contract has enums; the server validates the values either way. */
const asInput = (payload: ReturnType<typeof toPayload>, x?: Extras) =>
  ({
    ...payload,
    ...(x ? { woreda: x.woreda.trim() || null, nearby_schools: splitNames(x.schools), nearby_hospitals: splitNames(x.hospitals), nearby_markets: splitNames(x.markets) } : {}),
  }) as unknown as Omit<SaveDraftInput, 'id'>;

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
  const colors = useThemeColors();
  const [footerHeight, setFooterHeight] = useState(0);

  // The steppers and the floor picker show 0 / Ground until touched, so the form must HOLD those values: an empty string would
  // read "required" at submit while the screen says 0.
  const [values, setValues] = useState<WizardValues>(() => ({ ...emptyValues(), bedrooms: '0', bathrooms: '0', floor_count: '0' }));
  const [extras, setExtras] = useState<Extras>(emptyExtras);
  const [listingId, setListingId] = useState<string | null>(initialId ?? null);
  const [status, setStatus] = useState<string>('draft');
  const [detail, setDetail] = useState<ListingDetail | null>(null);
  const [media, setMedia] = useState<ListingMedia[]>([]);
  const [subCities, setSubCities] = useState<SubCityOption[]>([]);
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
        setExtras({ woreda: d.metadata?.woreda ?? '', schools: joinNames(d.metadata?.nearby_schools), hospitals: joinNames(d.metadata?.nearby_hospitals), markets: joinNames(d.metadata?.nearby_markets) });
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

  // counts edits, so a save knows whether anything changed while it was in flight
  const editSeq = useRef(0);

  const set = useCallback(<K extends keyof WizardValues>(key: K, value: WizardValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    editSeq.current += 1;
    setDirty(true);
    setMessage(undefined);
    setErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key as string];
      return next;
    });
  }, []);

  const setExtra = useCallback((key: keyof Extras, value: string) => {
    setExtras((x) => ({ ...x, [key]: value }));
    editSeq.current += 1;
    setDirty(true);
    setMessage(undefined);
  }, []);

  // ── Saving ──────────────────────────────────────────────────────────────────
  const remember = useCallback((d: ListingDetail) => {
    setDetail(d);
    setStatus(d.status);
    setListingId(d.id);
  }, []);

  // What a save reads is kept in refs, so a save that runs late (queued behind another, or after the screen is gone) still sends the
  // form as it is NOW, and a second save can never create a second draft.
  const valuesRef = useRef(values);
  const extrasRef = useRef(extras);
  const idRef = useRef<string | null>(initialId ?? null);
  const autosaveRef = useRef(autosave);
  const dirtyRef = useRef(dirty);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    valuesRef.current = values;
    extrasRef.current = extras;
    autosaveRef.current = autosave;
    dirtyRef.current = dirty;
  }, [values, extras, autosave, dirty]);

  /**
   * Save the WHOLE form as a draft (a draft or rejected listing only; a live one is saved by `saveLive`). The first save creates
   * the row, and it carries every field typed so far, not just purpose and location. Saves run one after another. `dirty` is
   * cleared only when nothing was edited while the request was in flight, otherwise those edits would never be saved.
   */
  const persist = useCallback((): Promise<void> => {
    const run = async (): Promise<void> => {
      if (!autosaveRef.current) return;
      const seq = editSeq.current;
      const v = valuesRef.current;
      const x = extrasRef.current;
      if (!idRef.current) {
        // The row cannot exist without a purpose, a type and a sub-city.
        if (Object.keys({ ...validateStep('purpose', v), ...validateStep('location', v) }).length > 0) return;
        const created = await saveDraft(asInput(toPayload(v), x));
        idRef.current = created.id;
        remember(created);
      } else {
        remember(await saveDraft({ id: idRef.current, ...asInput(toPayload(v), x) }));
      }
      if (editSeq.current === seq) setDirty(false);
    };
    const job = queue.current.then(run);
    queue.current = job.catch(() => undefined);
    return job;
  }, [remember]);

  // Autosave: the draft is created as soon as purpose, type and sub-city are filled in (the photos need a row to attach to), then
  // saved a moment after the lister stops typing. Nothing here waits for the back button.
  useEffect(() => {
    if (loading || !autosave) return;
    if (listingId && !dirty) return;
    const timer = setTimeout(() => {
      persist().catch((err) => setMessage({ tone: 'error', text: listingErrorMessage(err, t) }));
    }, listingId ? 900 : 300);
    return () => clearTimeout(timer);
    // `t` changes with the language only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, extras, dirty, listingId, autosave, loading, persist]);

  // Whatever is still unsaved when the screen goes (the iOS swipe back, the app sent to the background) is saved then.
  useEffect(() => {
    const flush = () => {
      if (autosaveRef.current && (dirtyRef.current || !idRef.current)) void persist().catch(() => undefined);
    };
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') flush();
    });
    return () => {
      sub.remove();
      flush();
    };
  }, [persist]);

  const saveLive = async () => {
    if (!listingId) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const saved = await updateListing(listingId, asInput(toPayload(values), extras));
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
  const verifyPhone = () => router.push('/verify-phone');

  // The phone gate is read once the draft exists, and again when the lister comes back from the OTP screen.
  const reviewing = Boolean(listingId);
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

  /** Validate every section; returns true when the form is complete, else shows the errors. */
  const validateAll = () => {
    const found: Partial<Record<string, FieldError>> = {};
    for (const s of WIZARD_STEPS) Object.assign(found, validateStep(s, values, { photoCount }));
    setErrors(found);
    if (Object.keys(found).length > 0) {
      const names = Object.keys(found).map((f) => t(fieldLabelKey(f, values.purpose)));
      setMessage({ tone: 'error', text: `${t('wizard.error.fixHighlighted')} ${[...new Set(names)].join(', ')}` });
      return false;
    }
    return true;
  };

  const submit = async () => {
    if (!validateAll()) return;
    if (!autosave) return saveLive();
    setBusy(true);
    setMessage(undefined);
    try {
      await persist();
      const id = idRef.current;
      if (!id) {
        setMessage({ tone: 'error', text: t('wizard.photos.needDraft') });
        return;
      }
      const result = await submitListing(id, paying ? planChoice?.duration : null);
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

  /** Leave: a draft is saved first (and if that fails the lister is told, not silently sent away); unsaved changes to a live listing are asked about. */
  const exit = useCallback(async () => {
    const confirmLeave = (body?: string) =>
      Alert.alert(t('wizard.leaveTitle'), body, [
        { text: t('wizard.stay'), style: 'cancel' },
        { text: t('wizard.leave'), style: 'destructive', onPress: () => router.back() },
      ]);
    if (autosave) {
      if (dirty || !listingId) {
        try {
          await persist();
        } catch (err) {
          confirmLeave(listingErrorMessage(err, t));
          return;
        }
      }
      router.back();
      return;
    }
    if (dirty) {
      confirmLeave();
      return;
    }
    router.back();
  }, [autosave, dirty, listingId, persist, router, t]);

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
  const caption = initialId ? t('wizard.editTitle') : t('wizard.newCaption');
  const subCityLabel = (() => {
    const s = subCities.find((x) => x.id === values.sub_city_id);
    return s ? `${s.subcityName}, ${s.cityName}` : '';
  })();

  if (loading || loadError || (initialId && !isEditableInWizard(status))) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
        <FormHeader title={title} caption={caption} onBack={() => router.back()} />
        <View className="flex-1 items-center justify-center gap-3 px-8">
          {loading ? <ActivityIndicator /> : <Body className="text-center">{loadError ?? t('wizard.notEditable')}</Body>}
        </View>
      </SafeAreaView>
    );
  }

  const stepProps = { values, errors, set };
  const primaryLabel = autosave
    ? paying ? t('posting.continue') : status === 'rejected' ? t('wizard.review.resubmit') : t('wizard.review.submit')
    : t('wizard.nav.saveChanges');

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <FormHeader title={title} caption={caption} onBack={() => void exit()} />

      <FormScrollView
        style={{ flex: 1 }}
        bottomOffset={footerHeight + 16}
        extraKeyboardSpace={footerHeight + 16}
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 24 }}
      >
        {autosave && status === 'rejected' && detail?.rejection_reason ? <RejectionNote stored={detail.rejection_reason} /> : null}
        {!autosave && detail?.pending_revision ? <Caption>{t('wizard.review.revisionSent')}</Caption> : null}

        <BasicSection {...stepProps} />
        <LocationStep {...stepProps} subCities={subCities} extras={extras} setExtra={setExtra} />
        <PhotosStep
          listingId={listingId}
          media={media}
          onMediaChange={setMedia}
          canReplaceVideo={status === 'active' || status === 'under_offer' || status === 'paused'}
          photoError={errors.photos && photoCount < LIMITS.minPhotos ? t('wizard.error.photosFew', { min: LIMITS.minPhotos }) : undefined}
        />
        <FeaturesSection {...stepProps} />
        <AmenitiesStep {...stepProps} />
        <NeighborhoodSection extras={extras} setExtra={setExtra} />
        <DescriptionSection {...stepProps} />
        {listingId ? (
          <ReviewStep
            listingId={listingId}
            values={values}
            autosave={autosave}
            photoCount={photoCount}
            subCityLabel={subCityLabel}
            phoneVerified={phoneVerified}
            refreshKey={checksKey}
            rejection={detail?.rejection_reason ?? null}
            onGoToStep={() => undefined}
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

      <StickyFormFooter className="border-t border-card-border bg-card-bg px-4 pt-4" onHeightChange={setFooterHeight}>
        <Button
          size="lg"
          leftIcon={<Send size={18} color={colors.white} strokeWidth={2.4} />}
          label={busy ? t('wizard.nav.saving') : primaryLabel}
          onPress={() => void submit()}
          loading={busy}
          disabled={busy || (autosave && (phoneVerified === false || (paying && planChoice?.duration == null)))}
          fullWidth
        />
      </StickyFormFooter>
    </SafeAreaView>
  );
}
