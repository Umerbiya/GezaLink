import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Camera, Loader2 } from 'lucide-react-native';
import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Caption, Heading } from '@/components/ui/typography';
import { processImage } from '@/lib/image-processor';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { pickImage, publicUrl, uploadProcessedImage } from '@/services/storage';

export default function EditProfileScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { broker, updateProfile } = useAuth();

  const [name, setName] = useState(broker?.full_name ?? '');
  const [avatarKey, setAvatarKey] = useState<string | null>(broker?.avatar_url ?? null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);

  const nameValid = name.trim().length >= 2;
  const dirty =
    name.trim() !== (broker?.full_name ?? '') || avatarKey !== (broker?.avatar_url ?? null);
  const avatarUrl = publicUrl(avatarKey);

  const initials = (broker?.full_name ?? 'B')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');

  const handlePickPhoto = async () => {
    const asset = await pickImage();
    if (!asset) return;
    setSaved(false);
    setError(undefined);
    setUploadingPhoto(true);
    try {
      const processed = await processImage(asset);
      const key = await uploadProcessedImage(processed.base64, 'broker-avatars');
      setAvatarKey(key);
    } catch (e) {
      Alert.alert('Upload failed', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async () => {
    setError(undefined);
    setSaved(false);
    if (!nameValid) {
      setError('Enter your full name.');
      return;
    }
    setSaving(true);
    const result = await updateProfile({
      full_name: name.trim(),
      ...(avatarKey && avatarKey !== broker?.avatar_url ? { avatar_url: avatarKey } : {}),
    });
    setSaving(false);
    if (result?.error) {
      setError(result.error);
      return;
    }
    setSaved(true);
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center justify-between px-4 pb-2 pt-2">
        <Button variant="ghost" label="Back" onPress={() => router.back()} />
        <Heading level="h3">Edit Profile</Heading>
        <View style={{ width: 60 }} />
      </View>

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, gap: 20 }}
        >
          {/* Avatar */}
          <View className="items-center gap-3">
            <Pressable onPress={handlePickPhoto} disabled={uploadingPhoto} className="active:opacity-80">
              {avatarUrl ? (
                <Image
                  source={{ uri: avatarUrl }}
                  style={{ width: 96, height: 96, borderRadius: 48 }}
                  contentFit="cover"
                />
              ) : (
                <View className="h-24 w-24 items-center justify-center rounded-full bg-brand-primary">
                  <Heading level="h1" className="text-white">
                    {initials}
                  </Heading>
                </View>
              )}
              <View className="absolute bottom-0 right-0 h-8 w-8 items-center justify-center rounded-full border-2 border-neutral-bg bg-brand-primary">
                {uploadingPhoto ? (
                  <Loader2 size={16} color={colors.white} strokeWidth={2.5} />
                ) : (
                  <Camera size={16} color={colors.white} strokeWidth={2.5} />
                )}
              </View>
            </Pressable>
            <Caption className="text-ink-muted">Tap to change your photo</Caption>
          </View>

          <View className="gap-4">
            <Input
              label="Full name"
              value={name}
              onChangeText={(v) => {
                setName(v);
                setSaved(false);
              }}
              autoCapitalize="words"
              textContentType="name"
              autoComplete="name"
            />

            {error ? <Caption className="text-danger">{error}</Caption> : null}

            {broker?.phone ? (
              <View className="gap-1.5">
                <Input label="Phone number" value={broker.phone} editable={false} />
                <Caption className="ml-1 text-ink-muted">Your verified sign-in number cannot be changed here.</Caption>
              </View>
            ) : null}

            {broker?.email ? (
              <View className="gap-1.5">
                <Input label="Email" value={broker.email} editable={false} />
                <Caption className="ml-1 text-ink-muted">Your verified sign-in email cannot be changed here.</Caption>
              </View>
            ) : null}
          </View>

          {saved ? (
            <Caption className="text-center text-brand-primary">Profile updated successfully.</Caption>
          ) : null}

          <Button
            label="Save Changes"
            size="lg"
            loading={saving}
            disabled={!dirty || !nameValid || saving || uploadingPhoto}
            onPress={handleSave}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
