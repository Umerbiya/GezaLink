import { useRouter } from 'expo-router';
import { CheckCircle2 } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Screen } from '@/components/ui/screen';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useThemeColors } from '@/providers/theme-provider';
import { useApplyForm } from './_layout';

export default function ApplySuccess() {
  const router = useRouter();
  const colors = useThemeColors();
  const { form } = useApplyForm();

  return (
    <Screen>
      <View className="flex-1 items-center justify-center gap-6 px-8">
        <View className="h-24 w-24 items-center justify-center rounded-full bg-success-bg">
          <CheckCircle2 size={48} color={colors.success} strokeWidth={2} />
        </View>
        <View className="items-center gap-2">
          <Heading level="h2" className="text-center">
            Application Submitted!
          </Heading>
          <Body muted className="text-center leading-6">
            Your application has been sent to the GezaLink team in your SubCity. You&apos;ll receive an SMS
            notification once it&apos;s reviewed.
          </Body>
        </View>
        {form.reference ? (
          <Card className="w-full items-center">
            <Caption>Reference</Caption>
            <Heading level="h3" className="mt-1 text-brand-primary">
              {form.reference}
            </Heading>
          </Card>
        ) : null}
        <Button label="Continue" size="lg" className="w-full" onPress={() => router.replace('/application-status')} />
      </View>
    </Screen>
  );
}
