import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { ArrowLeft, Camera, Mail, Phone, User } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { getFirstName, getFullName, getPhone } from '@/lib/user';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { getMyAvatarUrl, pickAvatarPhoto, uploadAvatarPhoto } from '@/services/supabase/media-upload';
import { resolveMediaUrl } from '@/services/supabase/listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** Tenant profile editor — updates the full name stored on the auth user. */
export default function ProfileScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { user, updateProfile } = useAuth();

  const [name, setName] = useState(() => getFullName(user));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const [avatarKey, setAvatarKey] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);

  const phone = getPhone(user);
  const email = user?.email ?? '';
  const initial = getFirstName(user).charAt(0).toUpperCase();

  const nameValid = name.trim().length >= 2;
  const dirty = name.trim() !== getFullName(user);

  useEffect(() => {
    let active = true;
    getMyAvatarUrl().then((key) => {
      if (active) setAvatarKey(key);
    });
    return () => {
      active = false;
    };
  }, []);

  const handlePickAvatar = async () => {
    if (!user) return;
    const photo = await pickAvatarPhoto();
    if (!photo) return;
    setAvatarUploading(true);
    try {
      const key = await uploadAvatarPhoto(user.id, photo);
      setAvatarKey(key);
    } catch (err) {
      Alert.alert(t('profile.uploadFailed'), err instanceof Error ? err.message : t('profile.tryAgain'));
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleSave = async () => {
    setError(undefined);
    setSaved(false);
    if (!nameValid) {
      setError(t('auth.errors.fullNameRequired'));
      return;
    }
    setSaving(true);
    const result = await updateProfile({ fullName: name.trim() });
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSaved(true);
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">{t('profile.title')}</Heading>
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
            <View className="relative">
              <View className="h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-brand-primary">
                {avatarKey ? (
                  <Image
                    source={{ uri: resolveMediaUrl(avatarKey) }}
                    style={{ width: 80, height: 80 }}
                    contentFit="cover"
                    alt="Your profile photo"
                  />
                ) : (
                  <Body className="text-[30px] font-bold text-white">{initial}</Body>
                )}
                {avatarUploading ? (
                  <View className="absolute inset-0 items-center justify-center bg-black/40">
                    <ActivityIndicator color={colors.white} />
                  </View>
                ) : null}
              </View>
              <IconButton
                accessibilityLabel={t('profile.changePhoto')}
                onPress={handlePickAvatar}
                disabled={avatarUploading}
                className="absolute -bottom-1 -right-1 h-8 w-8 rounded-full bg-brand-primary"
                icon={<Camera size={16} color={colors.white} strokeWidth={2} />}
              />
            </View>
          </View>

          <View className="gap-4">
            <InputField
              label={t('common.fullName')}
              value={name}
              onChangeText={(v) => {
                setName(v);
                setSaved(false);
              }}
              autoCapitalize="words"
              textContentType="name"
              autoComplete="name"
              error={error}
              leftIcon={<User size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            {phone ? (
              <View className="gap-1.5">
                <InputField
                  label={t('common.phoneNumber')}
                  value={phone}
                  editable={false}
                  leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
                />
                <Caption className="ml-1">{t('profile.phoneLocked')}</Caption>
              </View>
            ) : null}

            {email ? (
              <View className="gap-1.5">
                <InputField
                  label={t('common.email')}
                  value={email}
                  editable={false}
                  leftIcon={<Mail size={18} color={colors.ink.muted} strokeWidth={2} />}
                />
                <Caption className="ml-1">{t('profile.emailLocked')}</Caption>
              </View>
            ) : null}
          </View>

          {saved ? (
            <Caption className="text-center text-brand-primary">{t('profile.updated')}</Caption>
          ) : null}

          <Button
            label={t('profile.saveChanges')}
            size="lg"
            loading={saving}
            disabled={!dirty || !nameValid || saving}
            onPress={handleSave}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
