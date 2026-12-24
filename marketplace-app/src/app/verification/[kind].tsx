import { Image } from 'expo-image';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { Camera, ImagePlus, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Chip, FieldError, Section } from '@/components/lister/form-bits';
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { ScreenHeader } from '@/components/ui/screen-header';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import { Body, Caption } from '@/components/ui/typography';
import { errorCode, listingErrorMessage } from '@/lib/listing-errors';
import { takeRecovered } from '@/lib/pending-capture';
import {
  DOCUMENT_TYPES,
  EVIDENCE_LIMITS,
  isSubmittableKind,
  validateVerification,
  type VerificationField,
  type VerificationFieldError,
  type VerificationForm,
} from '@/lib/verification';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { useFlag } from '@/providers/remote-config-provider';
import {
  captureEvidence,
  pickEvidence,
  recoveredEvidence,
  submitVerificationWithPhotos,
  type CaptureResult,
  type EvidencePhoto,
} from '@/services/api/verification-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const FIELD_ERROR_KEY: Record<VerificationFieldError, MessageKey> = {
  required: 'verify.error.required',
  documentNoShort: 'verify.error.documentNoShort',
  documentNoLong: 'verify.error.documentNoLong',
  nameShort: 'verify.error.nameShort',
  nameLong: 'verify.error.nameLong',
  tin: 'verify.error.tin',
  date: 'verify.error.date',
  datePast: 'verify.error.datePast',
  photosFew: 'verify.error.photosFew',
};

/**
 * Submit an ID (an individual) or a trade licence (an agency) for review (S3.4 service, S3.6 screen). The document is photographed
 * with the camera, or chosen from the gallery, uploaded straight to the private bucket, and then submitted with its keys. A badge
 * is earned by a moderator's approval; nothing here grants one.
 */
export default function SubmitVerificationScreen() {
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const verificationOn = useFlag('v2_verification');
  if (!verificationOn) return <Redirect href="/my-listings" />;
  if (!isSubmittableKind(kind)) return <Redirect href="/verification" />;
  return <SubmitForm kind={kind} />;
}

function SubmitForm({ kind }: { kind: 'identity' | 'business_license' }) {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const limits = EVIDENCE_LIMITS[kind];
  const documents = DOCUMENT_TYPES[kind];

  const [documentType, setDocumentType] = useState(documents.length === 1 ? documents[0]! : '');
  const [documentNo, setDocumentNo] = useState('');
  const [name, setName] = useState('');
  const [tin, setTin] = useState('');
  const [expires, setExpires] = useState('');
  const [photos, setPhotos] = useState<EvidencePhoto[]>([]);
  // a shot taken while Android had killed the app (`lib/pending-capture.ts`)
  useEffect(() => {
    const assets = takeRecovered('evidence', kind);
    if (assets) void recoveredEvidence(assets).then((p) => p && setPhotos((all) => [...all, p].slice(0, limits.max)));
  }, [kind, limits.max]);
  const [errors, setErrors] = useState<Partial<Record<VerificationField, VerificationFieldError>>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const [needsPhone, setNeedsPhone] = useState(false);

  const form = (): VerificationForm => ({
    kind, document_type: documentType, document_no: documentNo, name, tin, expires_on: expires, evidenceCount: photos.length,
  });
  const err = (field: VerificationField) => (errors[field] ? t(FIELD_ERROR_KEY[errors[field] as VerificationFieldError]) : undefined);

  const add = async (source: () => Promise<CaptureResult>) => {
    setMessage(undefined);
    if (photos.length >= limits.max) return;
    const result = await source();
    if ('photo' in result) {
      setPhotos((p) => [...p, result.photo].slice(0, limits.max));
      setErrors((e) => ({ ...e, evidence: undefined }));
    } else if ('denied' in result) {
      setMessage(result.denied === 'camera' ? t('verify.photos.cameraDenied') : t('verify.photos.libraryDenied'));
    }
  };

  const submit = async () => {
    const found = validateVerification(form());
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setMessage(undefined);
    setNeedsPhone(false);
    try {
      await submitVerificationWithPhotos(form(), photos);
      Alert.alert(t('verify.submitted'));
      router.replace('/verification');
    } catch (e) {
      if (errorCode(e) === 'phone_not_verified') setNeedsPhone(true);
      setMessage(listingErrorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t(`verify.submitTitle.${kind}` as MessageKey)} onBack={() => router.back()} />
      <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 24 }}>
        <Caption>{t(`verify.submitIntro.${kind}` as MessageKey)}</Caption>

        <Section title={t('verify.photos.title')} hint={t(kind === 'identity' ? 'verify.photos.hintIdentity' : 'verify.photos.hintLicence')}>
          <View className="flex-row flex-wrap gap-3">
            {photos.map((p, i) => (
              <View key={p.uri} className="relative">
                <Image source={{ uri: p.uri }} style={{ width: 96, height: 96, borderRadius: 14 }} contentFit="cover" alt="" />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('verify.photos.remove', { n: i + 1 })}
                  onPress={() => setPhotos((all) => all.filter((x) => x.uri !== p.uri))}
                  hitSlop={6}
                  className="absolute -right-1.5 -top-1.5 h-6 w-6 items-center justify-center rounded-full bg-ink"
                >
                  <X size={14} color={colors.white} strokeWidth={2.5} />
                </Pressable>
              </View>
            ))}
          </View>
          <Caption>{t('verify.photos.count', { count: photos.length, max: limits.max })}</Caption>
          {photos.length < limits.max ? (
            <View className="gap-2">
              <Button
                label={t('verify.photos.camera')}
                leftIcon={<Camera size={18} color={colors.white} strokeWidth={2.2} />}
                onPress={() => void add(() => captureEvidence(kind))}
                disabled={busy}
              />
              <Button
                label={t('verify.photos.library')}
                variant="secondary"
                leftIcon={<ImagePlus size={18} color={colors.brand.dark} strokeWidth={2.2} />}
                onPress={() => void add(pickEvidence)}
                disabled={busy}
              />
            </View>
          ) : null}
          <FieldError message={err('evidence')} />
        </Section>

        <Section title={t('verify.field.documentType')}>
          {documents.length > 1 ? (
            <View className="gap-2">
              <View className="flex-row flex-wrap gap-2">
                {documents.map((d) => (
                  <Chip key={d} label={t(`verify.doc.${d}` as MessageKey)} active={documentType === d} onPress={() => setDocumentType(d)} />
                ))}
              </View>
              <FieldError message={err('document_type')} />
            </View>
          ) : (
            <Body className="text-[15px] font-medium">{t(`verify.doc.${documents[0]}` as MessageKey)}</Body>
          )}
          <InputField label={t('verify.field.documentNo')} value={documentNo} onChangeText={setDocumentNo} autoCapitalize="characters" maxLength={40} error={err('document_no')} />
          <InputField label={t('verify.field.name')} value={name} onChangeText={setName} autoCapitalize="words" maxLength={120} error={err('name')} />
          {kind === 'business_license' ? (
            <InputField label={t('verify.field.tin')} value={tin} onChangeText={setTin} autoCapitalize="characters" maxLength={30} error={err('tin')} />
          ) : null}
          <View>
            <InputField
              label={t(kind === 'identity' ? 'verify.field.expiresIdentity' : 'verify.field.expiresLicence')}
              value={expires}
              onChangeText={(v) => setExpires(v.replace(/[^\d-]/g, '').slice(0, 10))}
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              error={err('expires_on')}
            />
            <Caption className="ml-1 mt-1.5">{t('verify.field.dateHint')}</Caption>
          </View>
        </Section>

        <Caption>{t('verify.privacy')}</Caption>

        {message ? (
          <View className="gap-2 rounded-field border border-danger bg-danger-bg px-4 py-3">
            <Caption className="text-danger">{message}</Caption>
            {needsPhone ? <Button label={t('verify.phoneAction')} variant="secondary" onPress={() => router.push('/verify-phone')} /> : null}
          </View>
        ) : null}
      </FormScrollView>

      <StickyFormFooter className="border-t border-card-border bg-neutral-bg px-5 pt-3">
        <Button label={busy ? t('verify.submitting') : t('verify.submit')} onPress={() => void submit()} loading={busy} disabled={busy} fullWidth size="lg" />
      </StickyFormFooter>
    </SafeAreaView>
  );
}
