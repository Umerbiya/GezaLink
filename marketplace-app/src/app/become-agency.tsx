import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { AgencyImageField } from '@/components/agency-image-field';
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { AGENCY_LANGUAGES, LANGUAGE_LABELS, draftOfAgency, isValidSlug, slugify, toAgencyForm, validateAgencyDraft, type AgencyDraft, type AgencyFieldError } from '@/lib/agency';
import { cn } from '@/lib/cn';
import { planErrorMessage } from '@/lib/plan-errors';
import { useTranslation } from '@/providers/locale-provider';
import { checkAgencySlug, createAgency, fetchMyAgency, pickAgencyImage, saveAgency, uploadAgencyImage, type AgencyImageKind, type MyAgency } from '@/services/api/agency-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const EMPTY: AgencyDraft = {
  businessName: '', slug: '', aboutEn: '', aboutAm: '', address: '', phone: '', website: '', languages: ['en', 'am'], subCityId: null, logoKey: null, coverKey: null,
};

/**
 * Become an agency / the agency page (S6.4, S3.5): the account moves to `agency` and gets its public page in one server transaction
 * (`become_agency`); an agency edits the same fields (`update_agency_profile`). The page address is chosen once. The trade licence is the
 * verification flow, linked after saving: nothing here grants the badge.
 */
export default function BecomeAgencyScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const [existing, setExisting] = useState<MyAgency | null>(null);
  const [draft, setDraft] = useState<AgencyDraft>(EMPTY);
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugFree, setSlugFree] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<AgencyFieldError[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [done, setDone] = useState<'created' | 'saved' | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          const mine = await fetchMyAgency();
          setExisting(mine);
          if (mine) setDraft(draftOfAgency(mine));
          setError(undefined);
        } catch (err) {
          setError(planErrorMessage(err, t));
        } finally {
          setLoading(false);
        }
      })();
    }, [t]),
  );

  const set = <K extends keyof AgencyDraft>(key: K, value: AgencyDraft[K]) => {
    setDraft((d) => {
      const next = { ...d, [key]: value };
      // The address follows the business name until the person edits it.
      if (key === 'businessName' && !slugTouched && !existing) next.slug = slugify(String(value));
      return next;
    });
    setDone(null);
    if (key === 'slug' || key === 'businessName') setSlugFree(null);
  };

  const toggleLanguage = (code: string) =>
    set('languages', draft.languages.includes(code) ? draft.languages.filter((l) => l !== code) : [...draft.languages, code]);

  const [uploading, setUploading] = useState<AgencyImageKind | null>(null);
  /** What was picked in this session, shown before the CDN has it. */
  const [picked, setPicked] = useState<Partial<Record<AgencyImageKind, string>>>({});

  const changeImage = async (kind: AgencyImageKind) => {
    setError(undefined);
    try {
      const image = await pickAgencyImage(kind);
      if (!image) return;
      setUploading(kind);
      const key = await uploadAgencyImage(kind, image);
      setPicked((p) => ({ ...p, [kind]: image.uri }));
      set(kind === 'logo' ? 'logoKey' : 'coverKey', key);
    } catch (err) {
      setError(planErrorMessage(err, t));
    } finally {
      setUploading(null);
    }
  };

  const removeImage = (kind: AgencyImageKind) => {
    setPicked((p) => ({ ...p, [kind]: undefined }));
    set(kind === 'logo' ? 'logoKey' : 'coverKey', null);
  };

  const checkSlug = async () => {
    if (!isValidSlug(draft.slug)) return setFieldErrors(['slug']);
    try {
      setSlugFree(await checkAgencySlug(draft.slug));
      setError(undefined);
    } catch (err) {
      setError(planErrorMessage(err, t));
    }
  };

  const submit = async () => {
    const errors = validateAgencyDraft(draft, !existing);
    setFieldErrors(errors);
    if (errors.length > 0) return;
    setBusy(true);
    setError(undefined);
    try {
      if (existing) {
        setExisting(await saveAgency(toAgencyForm(draft)));
        setDone('saved');
      } else {
        await createAgency(draft.slug, toAgencyForm(draft));
        setExisting(await fetchMyAgency());
        setDone('created');
      }
    } catch (err) {
      setError(planErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const has = (f: AgencyFieldError) => fieldErrors.includes(f);

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={existing ? t('agency.title') : t('agency.createTitle')} onBack={() => router.back()} />
      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <FormScrollView contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 14 }}>
          {!existing ? <Caption>{t('agency.intro')}</Caption> : <Caption>{t('agency.viewPublic', { slug: existing.slug })}</Caption>}
          {existing?.license_number ? <Caption>{t('agency.licence', { number: existing.license_number })}</Caption> : null}

          <InputField label={t('agency.businessName')} value={draft.businessName} onChangeText={(v) => set('businessName', v)} error={has('businessName') ? t('planError.invalid_business_name') : undefined} maxLength={160} />

          {!existing ? (
            <View className="gap-2">
              <InputField
                label={t('agency.slug')}
                value={draft.slug}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(v) => {
                  setSlugTouched(true);
                  set('slug', v.toLowerCase());
                }}
                error={has('slug') ? t('planError.invalid_slug') : undefined}
                maxLength={60}
              />
              <Caption>{t('agency.slugHint', { slug: draft.slug || '...' })}</Caption>
              <View className="flex-row items-center gap-3">
                <Button label={t('agency.slugCheck')} variant="secondary" onPress={() => void checkSlug()} disabled={busy} />
                {slugFree === true ? <Caption>{t('agency.slugFree')}</Caption> : null}
                {slugFree === false ? <Caption className="text-danger">{t('agency.slugTaken')}</Caption> : null}
              </View>
            </View>
          ) : null}

          {(['logo', 'cover'] as const).map((kind) => (
            <AgencyImageField
              key={kind}
              kind={kind}
              localUri={picked[kind]}
              storageKey={kind === 'logo' ? draft.logoKey : draft.coverKey}
              uploading={uploading === kind}
              disabled={busy || uploading !== null}
              onChoose={() => void changeImage(kind)}
              onRemove={() => removeImage(kind)}
            />
          ))}

          <InputField label={t('agency.aboutEn')} value={draft.aboutEn} onChangeText={(v) => set('aboutEn', v)} multiline maxLength={2000} />
          <InputField label={t('agency.aboutAm')} value={draft.aboutAm} onChangeText={(v) => set('aboutAm', v)} multiline maxLength={2000} />
          <InputField label={t('agency.address')} value={draft.address} onChangeText={(v) => set('address', v)} maxLength={300} />
          <InputField label={t('agency.phone')} value={draft.phone} onChangeText={(v) => set('phone', v)} keyboardType="phone-pad" maxLength={40} />
          <InputField label={t('agency.website')} value={draft.website} onChangeText={(v) => set('website', v)} autoCapitalize="none" keyboardType="url" error={has('website') ? t('planError.invalid_website') : undefined} maxLength={300} />

          <View className="gap-2">
            <Body className="font-medium">{t('agency.languages')}</Body>
            <View className="flex-row flex-wrap gap-2">
              {AGENCY_LANGUAGES.map((code) => {
                const on = draft.languages.includes(code);
                return (
                  <Pressable
                    key={code}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    onPress={() => toggleLanguage(code)}
                    className={cn('h-10 items-center justify-center rounded-pill border px-4', on ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg')}
                  >
                    <Body className={cn('text-[14px]', on && 'font-medium text-brand-primary')}>{LANGUAGE_LABELS[code]}</Body>
                  </Pressable>
                );
              })}
            </View>
            {has('languages') ? <Caption className="text-danger">{t('planError.invalid_languages')}</Caption> : null}
          </View>

          <View accessibilityLiveRegion="polite" className="gap-2">
            {error ? <Caption className="text-danger">{error}</Caption> : null}
            {done === 'saved' ? <Caption>{t('agency.saved')}</Caption> : null}
            {done === 'created' ? <Caption>{t('agency.created')}</Caption> : null}
          </View>

          <Button label={existing ? t('agency.save') : t('agency.create')} size="lg" fullWidth loading={busy} disabled={busy || uploading !== null} onPress={() => void submit()} />
          {existing ? <Button label={t('agency.verifyLink')} variant="ghost" onPress={() => router.push('/verification')} /> : null}
        </FormScrollView>
      )}
    </SafeAreaView>
  );
}
