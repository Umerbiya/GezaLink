import * as Location from 'expo-location';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CheckCircle2, Contact2, Home, KeyRound, RefreshCw, Signature } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Input } from '@/components/ui/input';
import { Screen } from '@/components/ui/screen';
import { Caption, Heading } from '@/components/ui/typography';
import { NETWORK_ERROR_MESSAGE } from '@/services/rpc';
import { pickImage, takePhoto } from '@/services/storage';
import { processImage } from '@/lib/image-processor';
import { useThemeColors } from '@/providers/theme-provider';
import { getLocalDraftForOffer, newClientDraftId, saveLocalDraft } from '@/lib/agreement-draft-store';
import { normalizeCodeSerial, type LocalAgreementDraft } from '@/lib/agreement-payload';
import { useAuth } from '@/providers/auth-provider';
import {
  getOfferAgreement,
  markOwnerSigned,
  type OfferAgreementState,
  markTenantSigned,
  captureSignedAgreement,
  syncAgreementDraft,
  syncAllPendingAgreementDrafts,
  uploadAgreementPhoto,
} from '@/services/agreements';

function SectionHeader({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <View className="gap-1">
      <View className="flex-row items-center gap-2">
        {icon}
        <Heading level="h3">{title}</Heading>
      </View>
      {subtitle ? <Caption>{subtitle}</Caption> : null}
    </View>
  );
}

// draft/filled are locally-known-only states (no server round trip needed to
// progress past them); everything from tenant_signed on requires a synced
// serverId, same posture as the rest of the app's state-transition actions.
const STAGE_ORDER = ['draft', 'filled', 'tenant_signed', 'owner_signed', 'photo_uploaded', 'verified'];

export default function AgreementScreen() {
  const { offerId, showingRequestId } = useLocalSearchParams<{
    offerId: string;
    showingRequestId?: string;
  }>();
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { broker } = useAuth();

  const [clientDraftId] = useState(() => newClientDraftId());
  const [draft, setDraft] = useState<LocalAgreementDraft | null>(null);
  const [ownerName, setOwnerName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [tenantPhone, setTenantPhone] = useState('');
  const [agreedAmount, setAgreedAmount] = useState('');
  const [leasePeriodMonths, setLeasePeriodMonths] = useState('');
  const [otherTerms, setOtherTerms] = useState('');

  // The agreement as the server sees it. The draft above is only this device's copy: the
  // agreement may have been captured by someone else (an advisor at the showing), in which case
  // this broker, as the designated closer, only records the owner's signature and the photo.
  const [server, setServer] = useState<OfferAgreementState | null>(null);
  const [serverError, setServerError] = useState<string | undefined>();
  // The serial printed on the paper form: registering the photo binds that form to this agreement.
  const [codeSerial, setCodeSerial] = useState('');

  const [saving, setSaving] = useState(false);
  const [signing, setSigning] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const resumedRef = useRef(false);

  const loadServer = useCallback(async () => {
    if (!offerId) return;
    const res = await getOfferAgreement(offerId);
    setServer(res.data ?? null);
    setServerError(res.error ?? undefined);
  }, [offerId]);

  const loadResumed = useCallback(async () => {
    const existing = offerId ? await getLocalDraftForOffer(offerId) : null;
    if (existing) {
      resumedRef.current = true;
      setDraft(existing);
      setOwnerName(existing.ownerName ?? '');
      setOwnerPhone(existing.ownerPhone ?? '');
      setTenantName(existing.tenantName ?? '');
      setTenantPhone(existing.tenantPhone ?? '');
      setAgreedAmount(existing.agreedAmount ?? '');
      setLeasePeriodMonths(existing.leasePeriodMonths ? String(existing.leasePeriodMonths) : '');
      setOtherTerms(existing.otherTerms ?? '');
    }
  }, [offerId]);

  useEffect(() => {
    void (async () => {
      await loadResumed();
      await syncAllPendingAgreementDrafts();
      await loadServer();
    })();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncAllPendingAgreementDrafts();
    });
    return () => sub.remove();
  }, [loadResumed, loadServer]);

  const serverAgreement = server?.agreement ?? null;
  // Who may do what (D10): the capturer fills and records the tenant's signature; the capturer or
  // the designated closer records the owner's signature and the photo. The server re-checks all of it.
  const iCapture = serverAgreement ? serverAgreement.filled_by_me : true;
  const iClose = !!server?.is_closer;
  const agreementId = draft?.serverId ?? serverAgreement?.id ?? null;
  const status = serverAgreement?.status ?? draft?.serverStatus ?? 'draft';
  const stageIndex = STAGE_ORDER.indexOf(status);
  const isFilled = !!(ownerName.trim() && ownerPhone.trim() && tenantName.trim() && tenantPhone.trim() && agreedAmount.trim());
  const fieldsLocked = !iCapture || stageIndex >= STAGE_ORDER.indexOf('tenant_signed');

  const saveDraft = async () => {
    setError(undefined);
    setSaving(true);
    let lat: number | null = null;
    let lng: number | null = null;
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.granted) {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      }
    } catch {
      // GPS is best-effort — the draft still saves with a device timestamp.
    }

    const local: Omit<LocalAgreementDraft, 'pendingSync' | 'updatedAt'> = {
      clientDraftId: draft?.clientDraftId ?? clientDraftId,
      // Keyed by the accepted offer and nothing else — the server derives the listing, the
      // requirement and the customer from it.
      offerId,
      showingRequestId: showingRequestId || null,
      ownerName: ownerName.trim() || null,
      ownerPhone: ownerPhone.trim() || null,
      tenantName: tenantName.trim() || null,
      tenantPhone: tenantPhone.trim() || null,
      agreedAmount: agreedAmount.trim() || null,
      leasePeriodMonths: leasePeriodMonths ? Number(leasePeriodMonths) : null,
      otherTerms: otherTerms.trim() || null,
      deviceFilledAt: draft?.deviceFilledAt ?? new Date().toISOString(),
      fillLat: lat ?? draft?.fillLat ?? null,
      fillLng: lng ?? draft?.fillLng ?? null,
      serverId: draft?.serverId ?? null,
      serverStatus: draft?.serverStatus ?? null,
    };
    // Saved locally FIRST — offline-safe (Objective 3). Sync is best-effort.
    const saved = await saveLocalDraft(local);
    setDraft(saved);

    const res = await syncAgreementDraft(saved);
    setSaving(false);
    if (res.error) {
      // A refusal the broker must hear about (not their offer to fill, the offer is no longer
      // accepted, …) is different from being offline: the draft is safe on-device either way and
      // syncs automatically the next time the app is online.
      if (res.error !== NETWORK_ERROR_MESSAGE) setError(res.error);
      return;
    }
    setDraft((prev) => (prev ? { ...prev, serverId: res.data!.id, serverStatus: res.data!.status, pendingSync: false } : prev));
    void loadServer();
  };

  // A step that moved the agreement forward: take the new status, then re-read the server's view
  // (who captured it, whether a code is bound) so the buttons below follow the real state.
  const advanced = (status: string) => {
    setDraft((prev) => (prev ? { ...prev, serverStatus: status } : prev));
    void loadServer();
  };

  const doTenantSigned = async () => {
    if (!agreementId) return;
    setSigning(true);
    setError(undefined);
    const res = await markTenantSigned(agreementId, new Date().toISOString());
    setSigning(false);
    if (res.error) return setError(res.error);
    advanced(res.data!.status);
  };

  const doOwnerSigned = async () => {
    if (!agreementId) return;
    setSigning(true);
    setError(undefined);
    const res = await markOwnerSigned(agreementId, new Date().toISOString());
    setSigning(false);
    if (res.error) return setError(res.error);
    advanced(res.data!.status);
  };

  // P4.3: everything the paper proves, in one submit — both signatures, the photo and the code.
  // For the usual case where the form is already signed on both sides by the time it is entered.
  const doCapture = async (fromCamera: boolean) => {
    if (!isFilled) return;
    if (!normalizeCodeSerial(codeSerial)) return setError('Enter the code printed on the agreement form first.');
    const asset = fromCamera ? await takePhoto() : await pickImage();
    if (!asset) return;
    setUploadingPhoto(true);
    setError(undefined);
    try {
      // Same local-first save as the Save button, so the device keeps a copy whatever happens next.
      const base: LocalAgreementDraft = {
        clientDraftId: draft?.clientDraftId ?? clientDraftId,
        offerId,
        showingRequestId: showingRequestId || null,
        ownerName: ownerName.trim() || null,
        ownerPhone: ownerPhone.trim() || null,
        tenantName: tenantName.trim() || null,
        tenantPhone: tenantPhone.trim() || null,
        agreedAmount: agreedAmount.trim() || null,
        leasePeriodMonths: leasePeriodMonths ? Number(leasePeriodMonths) : null,
        otherTerms: otherTerms.trim() || null,
        deviceFilledAt: draft?.deviceFilledAt ?? new Date().toISOString(),
        fillLat: draft?.fillLat ?? null,
        fillLng: draft?.fillLng ?? null,
        serverId: draft?.serverId ?? null,
        serverStatus: draft?.serverStatus ?? null,
        pendingSync: true,
        updatedAt: new Date().toISOString(),
      };
      const saved = await saveLocalDraft(base);
      setDraft(saved);
      const processed = await processImage(asset);
      const res = await captureSignedAgreement(saved, processed.base64, codeSerial);
      if (res.error) {
        setError(res.error);
      } else {
        advanced(res.data!.status);
        Alert.alert(
          'Signed paper captured',
          iClose
            ? 'Both signatures, the photo and the code are recorded. Continue to close the deal.'
            : 'Both signatures, the photo and the code are recorded. The listing’s closer will finalize the deal.',
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Capture failed.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const doPhoto = async (fromCamera: boolean) => {
    if (!agreementId) return;
    if (!normalizeCodeSerial(codeSerial)) return setError('Enter the code printed on the agreement form first.');
    const asset = fromCamera ? await takePhoto() : await pickImage();
    if (!asset) return;
    setUploadingPhoto(true);
    setError(undefined);
    try {
      const processed = await processImage(asset);
      const res = await uploadAgreementPhoto(agreementId, processed.base64, codeSerial);
      if (res.error) {
        setError(res.error);
      } else {
        advanced(res.data!.status);
        Alert.alert(
          'Agreement photo saved',
          iClose
            ? 'The agreement is ready to close — re-enter the same code at Deal Closure.'
            : 'The agreement is ready. The listing’s closer will finalize the deal with the same code.',
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Photo upload failed.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  return (
    <Screen edges="none">
      <Header title="Fill Agreement" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(20, insets.bottom + 20), gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <Card className="flex-row items-center gap-2 bg-brand-tint">
            <Home size={18} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="flex-1 text-brand-dark">
              Fill this on-site — it saves to your device instantly, even offline, and syncs when you&apos;re back online.
            </Caption>
          </Card>

          {serverError ? <Caption className="text-danger">{serverError}</Caption> : null}
          {serverAgreement && !serverAgreement.filled_by_me ? (
            <Card className="gap-1 bg-brand-tint">
              <Caption className="font-semibold text-brand-dark">
                Captured by {serverAgreement.filled_by_name?.trim() || 'a GezaLink colleague'}
              </Caption>
              <Caption className="text-brand-dark">
                You can record the owner&apos;s signature and photograph the signed form once the tenant has signed.
              </Caption>
            </Card>
          ) : null}

          <Card className="gap-4">
            <SectionHeader
              icon={<Contact2 size={18} color={colors.brand.primary} strokeWidth={2} />}
              title="Parties & Terms"
              subtitle="Captured once, at fill time — this is the anti-leakage boundary: contact details are exchanged from this point on."
            />
            <Input label="Owner Name" required editable={!fieldsLocked} value={ownerName} onChangeText={setOwnerName} autoCapitalize="words" />
            <Input label="Owner Phone" required editable={!fieldsLocked} value={ownerPhone} onChangeText={setOwnerPhone} keyboardType="phone-pad" />
            <Input label="Tenant Name" required editable={!fieldsLocked} value={tenantName} onChangeText={setTenantName} autoCapitalize="words" />
            <Input label="Tenant Phone" required editable={!fieldsLocked} value={tenantPhone} onChangeText={setTenantPhone} keyboardType="phone-pad" />
            <Input label="Agreed Amount (ETB)" required editable={!fieldsLocked} value={agreedAmount} onChangeText={(v) => setAgreedAmount(v.replace(/[^0-9.]/g, ''))} keyboardType="numeric" />
            <Input label="Lease Period (months, optional)" editable={!fieldsLocked} value={leasePeriodMonths} onChangeText={(v) => setLeasePeriodMonths(v.replace(/[^0-9]/g, ''))} keyboardType="numeric" />
            <Input label="Other Terms (optional)" editable={!fieldsLocked} value={otherTerms} onChangeText={setOtherTerms} multiline />
            {!fieldsLocked ? (
              <Button label={draft?.serverId ? 'Update' : 'Save'} loading={saving} disabled={!isFilled} onPress={saveDraft} />
            ) : (
              <Caption className="text-ink-muted">Locked — signatures have already been recorded.</Caption>
            )}
            {draft?.pendingSync ? (
              <Caption className="text-brand-dark">Saved on this device — will sync automatically when online.</Caption>
            ) : null}
          </Card>

          {iCapture && (status === 'draft' || status === 'filled') ? (
            <Card className="gap-4">
              <SectionHeader
                icon={<Signature size={18} color={colors.brand.primary} strokeWidth={2} />}
                title="Paper already signed by both?"
                subtitle="Capture it in one go: the tenant and owner signatures, the photo of the signed form and its code are all recorded together. Otherwise use the steps below."
              />
              <Input
                label="Code printed on the form"
                value={codeSerial}
                onChangeText={(v) => setCodeSerial(v.toUpperCase())}
                autoCapitalize="characters"
                placeholder="e.g. GZ-2026-000123"
              />
              <View className="flex-row gap-3">
                <Button label="Take Photo" loading={uploadingPhoto} disabled={!isFilled || !normalizeCodeSerial(codeSerial)} className="flex-1" onPress={() => doCapture(true)} />
                <Button label="Choose Photo" variant="secondary" loading={uploadingPhoto} disabled={!isFilled || !normalizeCodeSerial(codeSerial)} className="flex-1" onPress={() => doCapture(false)} />
              </View>
            </Card>
          ) : null}

          {agreementId ? (
            <Card className="gap-4">
              <SectionHeader
                icon={<Signature size={18} color={colors.brand.primary} strokeWidth={2} />}
                title="Signatures"
                subtitle="Tenant signs at the showing; the owner's signature frequently follows hours or days later."
              />
              <View className="flex-row items-center justify-between">
                <Caption className="font-semibold">Tenant signature</Caption>
                {stageIndex >= STAGE_ORDER.indexOf('tenant_signed') ? (
                  <CheckCircle2 size={18} color={colors.slot.done} strokeWidth={2} />
                ) : (
                  <Button label="Confirm" size="sm" loading={signing} disabled={!iCapture || status !== 'filled'} onPress={doTenantSigned} />
                )}
              </View>
              <View className="flex-row items-center justify-between">
                <Caption className="font-semibold">Owner signature</Caption>
                {stageIndex >= STAGE_ORDER.indexOf('owner_signed') ? (
                  <CheckCircle2 size={18} color={colors.slot.done} strokeWidth={2} />
                ) : (
                  <Button
                    label="Confirm"
                    size="sm"
                    loading={signing}
                    disabled={!(iCapture || iClose) || status !== 'tenant_signed'}
                    onPress={doOwnerSigned}
                  />
                )}
              </View>
            </Card>
          ) : null}

          {agreementId && stageIndex >= STAGE_ORDER.indexOf('owner_signed') ? (
            <Card className="gap-4">
              <SectionHeader
                icon={<KeyRound size={18} color={colors.brand.primary} strokeWidth={2} />}
                title="Photo of the Signed Paper"
                subtitle="Photograph the fully-signed agreement and enter the Agreement Code printed on that form — the photo is the evidence for disputes, and the code ties this exact form to this deal."
              />
              {stageIndex >= STAGE_ORDER.indexOf('photo_uploaded') ? (
                <View className="flex-row items-center gap-2">
                  <CheckCircle2 size={18} color={colors.slot.done} strokeWidth={2} />
                  <Caption className="font-semibold">Photo saved — ready to close the deal.</Caption>
                </View>
              ) : (
                <View className="gap-3">
                  <Input
                    label="Code printed on the form"
                    required
                    value={codeSerial}
                    onChangeText={(v) => setCodeSerial(v.toUpperCase())}
                    autoCapitalize="characters"
                    placeholder="e.g. GZ-2026-000123"
                  />
                  <View className="flex-row gap-3">
                    <Button label="Take Photo" variant="secondary" loading={uploadingPhoto} disabled={!normalizeCodeSerial(codeSerial)} className="flex-1" onPress={() => doPhoto(true)} />
                    <Button label="Choose Photo" variant="secondary" loading={uploadingPhoto} disabled={!normalizeCodeSerial(codeSerial)} className="flex-1" onPress={() => doPhoto(false)} />
                  </View>
                </View>
              )}
            </Card>
          ) : null}

          {error ? <Caption className="text-danger">{error}</Caption> : null}

          {stageIndex >= STAGE_ORDER.indexOf('photo_uploaded') ? (
            iClose && broker?.tier === 'premium' ? (
              <Button
                label="Continue to Close Deal"
                size="lg"
                leftIcon={<RefreshCw size={18} color={colors.white} strokeWidth={2} />}
                onPress={() => router.push({ pathname: '/close-deal/[offerId]', params: { offerId } })}
              />
            ) : (
              <Caption className="text-center text-ink-muted">
                Done on your side. The deal is closed by the listing&apos;s Premium Broker, who re-enters the same code.
              </Caption>
            )
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
