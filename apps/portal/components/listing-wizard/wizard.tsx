'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Loader2 } from 'lucide-react';
import { saveDraftAction, submitListingAction, updateListingAction } from '@Gezalink/api/modules/listings/actions';
import { Link, useRouter } from '@/i18n/navigation';
import { VerifyContactLink } from '@/components/marketplace/verify-contact-link';
import { ChoiceGroup } from '@/components/marketplace/choice-group';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { PinPicker } from '@/components/listing-wizard/pin-picker';
import { PhotosStep, type PhotoItem } from '@/components/listing-wizard/photos-step';
import { ReviewChecks, type ChecksState } from '@/components/listing-wizard/review-step';
import { PostingFeePanel, type PlanChoice } from '@/components/listing-wizard/posting-fee';
import {
  AMENITIES, cityOptions, CONSTRUCTION_STATUSES, firstIncompleteStep, isAutosaveStatus, LIMITS, PROPERTY_TYPES, PURPOSES, toPayload,
  validateStep, WIZARD_STEPS, type Amenity, type CityOption, type FieldError, type WizardStep, type WizardValues,
} from '@/lib/listing-wizard';
import { parseRejection } from '@/lib/rejection';
import { errorCopyKey } from '@/lib/posting-fee';
import { cn, formatEtb, priceUnitForPurpose } from '@/lib/utils';

export interface WizardInitial {
  id: string | null;
  status: string;
  rejection_reason: string | null;
  values: WizardValues;
  photos: PhotoItem[];
  startStep?: WizardStep;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';
type Outcome = { kind: 'live' | 'review'; id: string } | null;

export function ListingWizard({ cities, initial }: { cities: CityOption[]; initial: WizardInitial }) {
  const t = useTranslations('wizard');
  const dash = useTranslations('dashboard');
  const posting = useTranslations('posting');
  const router = useRouter();
  const autosave = isAutosaveStatus(initial.status);
  const editing = initial.id !== null;

  const [stepIdx, setStepIdx] = useState(Math.max(0, WIZARD_STEPS.indexOf(initial.startStep ?? 'purpose')));
  const [values, setValues] = useState<WizardValues>(initial.values);
  const [photos, setPhotos] = useState<PhotoItem[]>(initial.photos);
  const [listingId, setListingId] = useState<string | null>(initial.id);
  const [errors, setErrors] = useState<Partial<Record<string, FieldError>>>({});
  const [save, setSave] = useState<SaveState>('idle');
  const [checks, setChecks] = useState<ChecksState | null>(null);
  const [checksKey, setChecksKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [needsPhone, setNeedsPhone] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // step 7's posting-fee line (S4.4): the plan the service reports and, when the lister has to pay, the duration they picked
  const [choice, setChoice] = useState<PlanChoice | null>(null);
  const paying = choice?.plan.mode === 'payment';

  // The city only narrows the sub-city list; the listing stores the sub-city. A saved one picks its city, else the first.
  const options = useMemo(() => cityOptions(cities, initial.values.sub_city_id), [cities, initial.values.sub_city_id]);
  const [cityId, setCityId] = useState(
    () => (options.find((c) => c.sub_cities.some((s) => s.id === initial.values.sub_city_id)) ?? options[0])?.id ?? '',
  );
  const subCities = options.find((c) => c.id === cityId)?.sub_cities ?? [];

  const step = WIZARD_STEPS[stepIdx]!;
  const set = <K extends keyof WizardValues>(key: K, value: WizardValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => (e[key as string] ? { ...e, [key as string]: undefined } : e));
    setNotice(null);
  };

  // ---- saving -------------------------------------------------------------------------------------------------------
  // The draft's id lives in a ref as well as state: the debounced autosave must see the id the first save just created.
  const idRef = useRef(listingId);

  const persist = useCallback(async (v: WizardValues): Promise<boolean> => {
    if (!autosave) return true;
    const id = idRef.current;
    // The row cannot exist without these three (spec §1); until they are chosen the form just holds the values.
    if (!id && (!v.purpose || !v.property_type || !v.sub_city_id)) return true;
    setSave('saving');
    const payload = toPayload(v);
    const res = await saveDraftAction(id ? { id, ...payload } : payload);
    if (res.error) {
      setSave('error');
      return false;
    }
    if (!id) {
      idRef.current = res.data.id;
      setListingId(res.data.id);
      // A query parameter, not the /edit path: the router follows history changes, and a different route would remount the wizard
      // (back to step 1) at the next action that refreshes the page. `?draft=` is only read on a fresh load (below).
      window.history.replaceState(null, '', `?draft=${res.data.id}`);
    }
    setSave('saved');
    return true;
  }, [autosave]);

  // A reload of `/new?draft=<id>`: the saved draft opens in the edit screen.
  useEffect(() => {
    const draft = new URLSearchParams(window.location.search).get('draft');
    if (initial.id === null && draft) router.replace(`/dashboard/listings/${draft}/edit`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only: during the session the wizard already holds the draft
  }, []);

  // Autosave a moment after the lister stops typing, once the draft exists.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!autosave || !idRef.current) return;
    const timer = setTimeout(() => { void persist(values); }, 1500);
    return () => clearTimeout(timer);
  }, [values, autosave, persist]);

  const goto = (idx: number) => {
    setStepIdx(Math.min(Math.max(idx, 0), WIZARD_STEPS.length - 1));
    window.scrollTo({ top: 0 });
  };

  const next = async () => {
    const found = validateStep(step, values, { photoCount: photos.length });
    if (Object.keys(found).length > 0) return setErrors(found);
    if (!(await persist(values))) return;
    if (WIZARD_STEPS[stepIdx + 1] === 'review') setChecksKey((k) => k + 1);
    goto(stepIdx + 1);
  };

  const submit = async () => {
    if (!listingId) return;
    const incomplete = firstIncompleteStep(values, photos.length);
    if (incomplete && incomplete !== 'review') {
      setErrors(validateStep(incomplete, values, { photoCount: photos.length }));
      return goto(WIZARD_STEPS.indexOf(incomplete));
    }
    setSubmitting(true);
    setProblem(null);
    setNeedsPhone(false);
    if (!(await persist(values))) { setSubmitting(false); return; }
    const res = await submitListingAction(listingId, paying ? choice?.duration : null);
    setSubmitting(false);
    if (res.error) {
      if (res.error.message === 'phone_not_verified') return setNeedsPhone(true);
      const key = errorCopyKey('posting', res.error);
      if (posting.has(key as never)) return setProblem(posting(key as never));
      return setProblem(dash.has(`errors.${res.error.message}` as never) ? dash(`errors.${res.error.message}` as never) : dash('errors.generic'));
    }
    // billing on and nothing in stock: the listing waits for payment, and the next screen says how to pay
    if (res.data.order) return router.push(`/dashboard/orders/${res.data.order.id}`);
    setOutcome({ kind: res.data.status === 'active' ? 'live' : 'review', id: listingId });
  };

  const saveChanges = async () => {
    if (!listingId) return;
    const incomplete = firstIncompleteStep(values, photos.length);
    if (incomplete && incomplete !== 'review') {
      setErrors(validateStep(incomplete, values, { photoCount: photos.length }));
      return goto(WIZARD_STEPS.indexOf(incomplete));
    }
    setSubmitting(true);
    setProblem(null);
    const res = await updateListingAction({ id: listingId, ...toPayload(values) });
    setSubmitting(false);
    if (res.error) return setProblem(dash.has(`errors.${res.error.message}` as never) ? dash(`errors.${res.error.message}` as never) : dash('errors.generic'));
    setNotice(res.data.pending_revision ? t('review.revisionSent') : t('nav.changesSaved'));
  };

  const subCityName = subCities.find((s) => s.id === values.sub_city_id)?.name ?? '';
  const rejection = initial.status === 'rejected' ? parseRejection(initial.rejection_reason) : null;
  const err = (k: string) => (errors[k] ? (t as unknown as (k: string, v?: Record<string, unknown>) => string)(`errors.${errors[k]}`, { min: k === 'title' ? LIMITS.minTitle : k === 'description' ? LIMITS.minDescription : LIMITS.minPhotos }) : null);
  const typeItems = useMemo(() => PROPERTY_TYPES.map((v) => ({ value: v, label: t(`fields.types.${v}`) })), [t]);

  if (outcome) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-brand-light text-brand-text" aria-hidden><CheckCircle2 className="size-7" /></span>
        <h1 className="mt-4 text-2xl font-bold heading-1">{outcome.kind === 'live' ? t('review.wentLive') : t('review.inReview')}</h1>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {outcome.kind === 'live' && <Link href={`/listings/${outcome.id}`} className={buttonVariants({ size: 'md' })}>{t('review.viewListing')}</Link>}
          <Link href="/dashboard" className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('nav.toDashboard')}</Link>
        </div>
      </div>
    );
  }

  const fieldInput = (key: keyof WizardValues & string, label: string, opts: { hint?: string; type?: string; inputMode?: 'numeric' | 'decimal'; max?: number } = {}) => (
    <div>
      <Label htmlFor={`f-${key}`}>{label}</Label>
      <Input
        id={`f-${key}`} controlSize="md" className="mt-1.5" value={String(values[key] ?? '')} inputMode={opts.inputMode} type={opts.type}
        maxLength={opts.max} aria-invalid={errors[key] ? true : undefined} aria-describedby={errors[key] ? `e-${key}` : opts.hint ? `h-${key}` : undefined}
        onChange={(e) => set(key, e.target.value as never)}
      />
      {opts.hint && !errors[key] && <p id={`h-${key}`} className="mt-1 text-xs text-muted-foreground">{opts.hint}</p>}
      {errors[key] && <p id={`e-${key}`} role="alert" className="mt-1 text-sm text-danger-text">{err(key)}</p>}
    </div>
  );

  return (
    <div className="mx-auto max-w-3xl">
      <header>
        <h1 className="text-2xl font-bold heading-1 sm:text-3xl">{editing ? t('editTitle') : t('title')}</h1>
        <nav aria-label={t('progressLabel')} className="mt-4">
          <ol className="flex gap-1.5">
            {WIZARD_STEPS.map((s, i) => (
              <li key={s} className="flex-1">
                <span className={cn('block h-1.5 rounded-full', i <= stepIdx ? 'bg-primary' : 'bg-muted')} aria-hidden />
                <span className="sr-only">{t(`steps.${s}`)}{i === stepIdx ? ` (${t('stepOf', { step: i + 1, count: WIZARD_STEPS.length })})` : ''}</span>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-sm text-muted-foreground" aria-current="step">
            {t('stepOf', { step: stepIdx + 1, count: WIZARD_STEPS.length })} · <span className="font-medium text-foreground">{t(`steps.${step}`)}</span>
          </p>
        </nav>
      </header>

      {rejection && (
        <Alert className="mt-4" variant="destructive">
          <AlertTriangle aria-hidden />
          <AlertTitle>{t('review.rejectedNoteTitle')}</AlertTitle>
          <AlertDescription>{dash.has(`reasons.${rejection.code}` as never) ? dash(`reasons.${rejection.code}` as never) : rejection.code}{rejection.note ? `: ${rejection.note}` : ''}</AlertDescription>
        </Alert>
      )}
      {!autosave && editing && <Alert className="mt-4"><AlertDescription>{t('review.liveNote')}</AlertDescription></Alert>}

      <section aria-labelledby="step-heading" className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <h2 id="step-heading" className="text-lg font-semibold">{t(`steps.${step}`)}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t(`stepHints.${step}`)}</p>

        <div className="mt-5 space-y-5">
          {step === 'purpose' && (
            <>
              <div>
                <p id="purpose-label" className="mb-1.5 text-sm font-medium">{t('fields.purpose')}</p>
                <ChoiceGroup
                  aria-labelledby="purpose-label" value={values.purpose ? [values.purpose] : []}
                  choices={PURPOSES.map((p) => ({ value: p, label: t(p === 'rent' ? 'fields.purposeRent' : 'fields.purposeSale') }))}
                  onChange={(v) => set('purpose', (v[0] ?? '') as WizardValues['purpose'])}
                />
                {errors.purpose && <p role="alert" className="mt-1 text-sm text-danger-text">{err('purpose')}</p>}
              </div>
              <div>
                <p id="type-label" className="mb-1.5 text-sm font-medium">{t('fields.propertyType')}</p>
                <ChoiceGroup
                  aria-labelledby="type-label" value={values.property_type ? [values.property_type] : []} choices={typeItems}
                  onChange={(v) => set('property_type', (v[0] ?? '') as WizardValues['property_type'])}
                />
                {errors.property_type && <p role="alert" className="mt-1 text-sm text-danger-text">{err('property_type')}</p>}
              </div>
            </>
          )}

          {step === 'location' && (
            <>
              <div>
                <Label htmlFor="f-city_id">{t('fields.city')}</Label>
                <Select
                  items={options.map((c) => ({ value: c.id, label: c.name }))} value={cityId || null}
                  onValueChange={(v) => {
                    if (!v || v === cityId) return;
                    setCityId(v);
                    set('sub_city_id', '');
                  }}
                >
                  <SelectTrigger id="f-city_id" size="md" className="mt-1.5 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="f-sub_city_id">{t('fields.subCity')}</Label>
                <Select items={subCities.map((s) => ({ value: s.id, label: s.name }))} value={values.sub_city_id || null} onValueChange={(v) => set('sub_city_id', v ?? '')}>
                  <SelectTrigger id="f-sub_city_id" size="md" className="mt-1.5 w-full" aria-invalid={errors.sub_city_id ? true : undefined}>
                    <SelectValue placeholder={t('fields.subCityPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {subCities.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {errors.sub_city_id && <p role="alert" className="mt-1 text-sm text-danger-text">{err('sub_city_id')}</p>}
              </div>
              {fieldInput('neighborhood', t('fields.neighborhood'), { hint: t('fields.neighborhoodHint'), max: 120 })}
              <PinPicker
                lat={values.lat} lng={values.lng}
                onChange={(lat, lng) => { setValues((v) => ({ ...v, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) })); setErrors((e) => ({ ...e, lat: undefined })); }}
                onClear={() => setValues((v) => ({ ...v, lat: null, lng: null }))}
              />
              {errors.lat && <p role="alert" className="text-sm text-danger-text">{err('lat')}</p>}
            </>
          )}

          {step === 'details' && (
            <>
              {fieldInput('title', t('fields.title'), { hint: t('fields.titleHint', { min: LIMITS.minTitle }), max: LIMITS.maxTitle })}
              <div>
                <Label htmlFor="f-description">{t('fields.description')}</Label>
                <Textarea
                  id="f-description" className="mt-1.5" rows={6} maxLength={LIMITS.maxDescription} value={values.description}
                  aria-invalid={errors.description ? true : undefined} aria-describedby={errors.description ? 'e-description' : 'h-description'}
                  onChange={(e) => set('description', e.target.value)}
                />
                {errors.description
                  ? <p id="e-description" role="alert" className="mt-1 text-sm text-danger-text">{err('description')}</p>
                  : <p id="h-description" className="mt-1 text-xs text-muted-foreground">{t('fields.descriptionHint', { min: LIMITS.minDescription })} ({values.description.trim().length}/{LIMITS.minDescription})</p>}
              </div>
              {values.property_type !== 'land' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {fieldInput('bedrooms', t('fields.bedrooms'), { inputMode: 'numeric' })}
                  {fieldInput('bathrooms', t('fields.bathrooms'), { inputMode: 'numeric' })}
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                {fieldInput('area_sqm', t('fields.area'), { inputMode: 'decimal' })}
                {fieldInput('floor_count', t('fields.floors'), { inputMode: 'numeric' })}
              </div>
              <div>
                <p id="construction-label" className="mb-1.5 text-sm font-medium">{t('fields.construction')}</p>
                <ChoiceGroup
                  aria-labelledby="construction-label" value={[values.construction_status]}
                  choices={CONSTRUCTION_STATUSES.map((c) => ({ value: c, label: t(`fields.constructionOptions.${c}`) }))}
                  onChange={(v) => set('construction_status', (v[0] ?? 'ready_to_move') as WizardValues['construction_status'])}
                />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                <Label htmlFor="f-furnished" className="font-medium">{t('fields.furnished')}</Label>
                <Switch id="f-furnished" checked={values.is_furnished} onCheckedChange={(c) => set('is_furnished', c)} />
              </div>
            </>
          )}

          {step === 'amenities' && (
            <ul className="grid gap-2 sm:grid-cols-2">
              {AMENITIES.map((a) => (
                <li key={a}>
                  <Label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3 font-normal hover:bg-muted has-data-checked:border-primary has-data-checked:bg-brand-light/50">
                    <Checkbox
                      checked={values.amenities.includes(a)}
                      onCheckedChange={(c) => set('amenities', c ? [...values.amenities, a as Amenity] : values.amenities.filter((x) => x !== a))}
                    />
                    {t(`amenities.${a}`)}
                  </Label>
                </li>
              ))}
            </ul>
          )}

          {step === 'photos' && (
            <>
              <PhotosStep listingId={listingId} photos={photos} onChange={(p) => { setPhotos(p); setErrors({}); }} />
              {errors.photos && <p role="alert" className="text-sm text-danger-text">{err('photos')}</p>}
            </>
          )}

          {step === 'price' && (
            <>
              {fieldInput('price', t(values.purpose === 'sale' ? 'fields.priceSale' : 'fields.priceRent'), { inputMode: 'decimal' })}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                <Label htmlFor="f-negotiable" className="font-medium">{t('fields.negotiable')}</Label>
                <Switch id="f-negotiable" checked={values.is_negotiable} onCheckedChange={(c) => set('is_negotiable', c)} />
              </div>
              {fieldInput('available_from', t('fields.availability'), { type: 'date' })}
            </>
          )}

          {step === 'review' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-border p-4">
                <h3 className="text-sm font-semibold">{t('review.summary')}</h3>
                <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  {([
                    ['purpose', t('fields.purpose'), values.purpose ? t(values.purpose === 'rent' ? 'fields.purposeRent' : 'fields.purposeSale') : '—'],
                    ['purpose', t('fields.propertyType'), values.property_type ? t(`fields.types.${values.property_type}`) : '—'],
                    ['location', t('fields.subCity'), [subCityName, values.neighborhood].filter(Boolean).join(', ') || '—'],
                    ['details', t('fields.title'), values.title || '—'],
                    ['photos', t('steps.photos'), t('photos.count', { count: photos.length, max: LIMITS.maxPhotos })],
                    ['price', t('fields.price'), Number(values.price.replace(/,/g, '')) > 0 ? formatEtb(values.price.replace(/,/g, ''), priceUnitForPurpose((values.purpose || 'rent') as 'rent' | 'sale')) : '—'],
                  ] as const).map(([s, label, value], i) => (
                    <div key={i} className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5">
                      <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="truncate font-medium">{value}</dd></div>
                      <Button type="button" variant="brand-link" size="sm" onClick={() => goto(WIZARD_STEPS.indexOf(s))}>{t('review.edit')}</Button>
                    </div>
                  ))}
                </dl>
              </div>

              {autosave && listingId && <ReviewChecks listingId={listingId} refreshKey={checksKey} onResult={setChecks} onGoToStep={(s) => goto(WIZARD_STEPS.indexOf(s))} />}
              {autosave && listingId && <PostingFeePanel listingId={listingId} refreshKey={checksKey} onChange={setChoice} />}

              {needsPhone && (
                <Alert>
                  <AlertTitle>{t('review.phoneTitle')}</AlertTitle>
                  <AlertDescription><p>{t('review.phoneBody')}</p><div className="mt-2"><VerifyContactLink /></div></AlertDescription>
                </Alert>
              )}
              {problem && <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert>}
              {notice && <Alert role="status"><Check aria-hidden /><AlertDescription>{notice}</AlertDescription></Alert>}
              {autosave && <p className="text-sm text-muted-foreground">{t('review.submitHint')}</p>}
            </div>
          )}
        </div>
      </section>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="outline" size="touch" disabled={stepIdx === 0 || submitting} onClick={() => goto(stepIdx - 1)}>
          <ArrowLeft aria-hidden className="rtl:rotate-180" /> {t('nav.back')}
        </Button>
        <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
          {autosave && save === 'saving' && <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> {t('nav.saving')}</span>}
          {autosave && save === 'saved' && <span className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-brand-text" aria-hidden /> {t('nav.saved')}</span>}
          {save === 'error' && <span className="text-danger-text">{t('nav.saveFailed')}</span>}
        </p>
        {step !== 'review' ? (
          <Button type="button" size="touch" disabled={save === 'saving'} onClick={() => void next()}>
            {t('nav.continue')} <ArrowRight aria-hidden className="rtl:rotate-180" />
          </Button>
        ) : autosave ? (
          <Button
            type="button" size="touch"
            disabled={submitting || !listingId || (checks?.rows.some((r) => r.check === 'required_fields' && r.status === 'fail') ?? false)
              || (paying && choice?.duration == null)}
            onClick={() => void submit()}
          >
            {submitting ? t('review.submitting') : paying ? posting('continue') : initial.status === 'rejected' ? t('review.resubmit') : t('review.submit')}
          </Button>
        ) : (
          <Button type="button" size="touch" disabled={submitting} onClick={() => void saveChanges()}>
            {submitting ? t('nav.saving') : t('nav.saveChanges')}
          </Button>
        )}
      </div>
    </div>
  );
}
