import { useRouter } from 'expo-router';
import { ArrowLeft, User } from 'lucide-react-native';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Caption, Heading } from '@/components/ui/typography';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';

export default function EditProfileScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { broker, updateProfile } = useAuth();

  const [name, setName] = useState(broker?.full_name ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);

  const nameValid = name.trim().length >= 2;
  const dirty = name.trim() !== (broker?.full_name ?? '');

  const handleSave = async () => {
    setError(undefined);
    setSaved(false);
    if (!nameValid) {
      setError('Enter your full name.');
      return;
    }
    setSaving(true);
    const result = await updateProfile({ full_name: name.trim() });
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
                <Input
                  label="Phone number"
                  value={broker.phone}
                  editable={false}
                />
                <Caption className="ml-1 text-ink-muted">Your verified sign-in number cannot be changed here.</Caption>
              </View>
            ) : null}

            {broker?.email ? (
              <View className="gap-1.5">
                <Input
                  label="Email"
                  value={broker.email}
                  editable={false}
                />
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
            disabled={!dirty || !nameValid || saving}
            onPress={handleSave}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
