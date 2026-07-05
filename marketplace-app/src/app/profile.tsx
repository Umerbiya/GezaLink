import { useRouter } from 'expo-router';
import { ArrowLeft, Mail, Phone, User } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { getFirstName, getFullName, getPhone } from '@/lib/user';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

/** Tenant profile editor — updates the full name stored on the auth user. */
export default function ProfileScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { user, updateProfile } = useAuth();

  const [name, setName] = useState(() => getFullName(user));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);

  const phone = getPhone(user);
  const email = user?.email ?? '';
  const initial = getFirstName(user).charAt(0).toUpperCase();

  const nameValid = name.trim().length >= 2;
  const dirty = name.trim() !== getFullName(user);

  const handleSave = async () => {
    setError(undefined);
    setSaved(false);
    if (!nameValid) {
      setError('Enter your full name.');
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
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">Edit Profile</Heading>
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
            <View className="h-20 w-20 items-center justify-center rounded-full bg-brand-primary">
              <Body className="text-[30px] font-bold text-white">{initial}</Body>
            </View>
          </View>

          <View className="gap-4">
            <InputField
              label="Full name"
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
                  label="Phone number"
                  value={phone}
                  editable={false}
                  leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
                />
                <Caption className="ml-1">Your verified sign-in number cannot be changed here.</Caption>
              </View>
            ) : null}

            {email ? (
              <View className="gap-1.5">
                <InputField
                  label="Email"
                  value={email}
                  editable={false}
                  leftIcon={<Mail size={18} color={colors.ink.muted} strokeWidth={2} />}
                />
                <Caption className="ml-1">Your verified sign-in email cannot be changed here.</Caption>
              </View>
            ) : null}
          </View>

          {saved ? (
            <Caption className="text-center text-brand-primary">Profile updated.</Caption>
          ) : null}

          <Button
            label="Save changes"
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
