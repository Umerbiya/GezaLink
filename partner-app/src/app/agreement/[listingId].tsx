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
import { pickImage, takePhoto } from '@/services/storage';
import { processImage } from '@/lib/image-processor';
import { useThemeColors } from '@/providers/theme-provider';
import {
  getLocalDraftForListing,
  newClientDraftId,
  saveLocalDraft,
  type LocalAgreementDraft,
} from '@/lib/agreement-draft-store';
import {
  markOwnerSigned,
  markTenantSigned,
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
  const { listingId, showingRequestId, leadId } = useLocalSearchParams<{
    listingId: string;
    showingRequestId?: string;
    leadId?: string;
  }>();
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();

  const [clientDraftId] = useState(() => newClientDraftId());
  const [draft, setDraft] = useState<LocalAgreementDraft | null>(null);
  const [ownerName, setOwnerName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [tenantPhone, setTenantPhone] = useState('');
  const [agreedAmount, setAgreedAmount] = useState('');
  const [leasePeriodMonths, setLeasePeriodMonths] = useState('');
  const [otherTerms, setOtherTerms] = useState('');

  const [saving, setSaving] = useState(false);
  const [signing, setSigning] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const resumedRef = useRef(false);

  const loadResumed = useCallback(async () => {
    const existing = await getLocalDraftForListing(listingId);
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
  }, [listingId]);

  useEffect(() => {
    void (async () => {
      await loadResumed();
      await syncAllPendingAgreementDrafts();
    })();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncAllPendingAgreementDrafts();
    });
    return () => sub.remove();
  }, [loadResumed]);

  const status = draft?.serverStatus ?? 'draft';
  const stageIndex = STAGE_ORDER.indexOf(status);
  const isFilled = !!(ownerName.trim() && ownerPhone.trim() && tenantName.trim() && tenantPhone.trim() && agreedAmount.trim());
  const fieldsLocked = stageIndex >= STAGE_ORDER.indexOf('tenant_signed');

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
      listingId,
      showingRequestId: showingRequestId || null,
      leadId: leadId || null,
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
      // Not a failure — the draft is safe on-device and will sync automatically
      // the next time the app is online (mount / foreground).
      return;
    }
    setDraft((prev) => (prev ? { ...prev, serverId: res.data!.id, serverStatus: res.data!.status, pendingSync: false } : prev));
  };

  const doTenantSigned = async () => {
    if (!draft?.serverId) return;
    setSigning(true);
    setError(undefined);
    const res = await markTenantSigned(draft.serverId, new Date().toISOString());
    setSigning(false);
    if (res.error) return setError(res.error);
    setDraft((prev) => (prev ? { ...prev, serverStatus: res.data!.status } : prev));
  };

  const doOwnerSigned = async () => {
    if (!draft?.serverId) return;
    setSigning(true);
    setError(undefined);
    const res = await markOwnerSigned(draft.serverId, new Date().toISOString());
    setSigning(false);
    if (res.error) return setError(res.error);
    setDraft((prev) => (prev ? { ...prev, serverStatus: res.data!.status } : prev));
  };

  const doPhoto = async (fromCamera: boolean) => {
    if (!draft?.serverId) return;
    const asset = fromCamera ? await takePhoto() : await pickImage();
    if (!asset) return;
    setUploadingPhoto(true);
    setError(undefined);
    try {
      const processed = await processImage(asset);
      const res = await uploadAgreementPhoto(draft.serverId, processed.base64);
      if (res.error) {
        setError(res.error);
      } else {
        setDraft((prev) => (prev ? { ...prev, serverStatus: res.data!.status } : prev));
        Alert.alert('Agreement photo saved', 'The Agreement is now ready to close — enter its code at Deal Closure.');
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

          {draft?.serverId ? (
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
                  <Button label="Confirm" size="sm" loading={signing} disabled={status !== 'filled'} onPress={doTenantSigned} />
                )}
              </View>
              <View className="flex-row items-center justify-between">
                <Caption className="font-semibold">Owner signature</Caption>
                {stageIndex >= STAGE_ORDER.indexOf('owner_signed') ? (
                  <CheckCircle2 size={18} color={colors.slot.done} strokeWidth={2} />
                ) : (
                  <Button label="Confirm" size="sm" loading={signing} disabled={status !== 'tenant_signed'} onPress={doOwnerSigned} />
                )}
              </View>
            </Card>
          ) : null}

          {draft?.serverId && stageIndex >= STAGE_ORDER.indexOf('owner_signed') ? (
            <Card className="gap-4">
              <SectionHeader
                icon={<KeyRound size={18} color={colors.brand.primary} strokeWidth={2} />}
                title="Photo of the Signed Paper"
                subtitle="Photograph the fully-signed agreement, showing its Agreement Code — the evidentiary artifact for disputes."
              />
              {stageIndex >= STAGE_ORDER.indexOf('photo_uploaded') ? (
                <View className="flex-row items-center gap-2">
                  <CheckCircle2 size={18} color={colors.slot.done} strokeWidth={2} />
                  <Caption className="font-semibold">Photo saved — ready to close the deal.</Caption>
                </View>
              ) : (
                <View className="flex-row gap-3">
                  <Button label="Take Photo" variant="secondary" loading={uploadingPhoto} className="flex-1" onPress={() => doPhoto(true)} />
                  <Button label="Choose Photo" variant="secondary" loading={uploadingPhoto} className="flex-1" onPress={() => doPhoto(false)} />
                </View>
              )}
            </Card>
          ) : null}

          {error ? <Caption className="text-danger">{error}</Caption> : null}

          {stageIndex >= STAGE_ORDER.indexOf('photo_uploaded') && leadId ? (
            <Button
              label="Continue to Close Deal"
              size="lg"
              leftIcon={<RefreshCw size={18} color={colors.white} strokeWidth={2} />}
              onPress={() => router.push({ pathname: '/close-deal/[leadId]', params: { leadId } })}
            />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
