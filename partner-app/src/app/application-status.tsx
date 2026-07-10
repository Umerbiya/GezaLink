import { useRouter } from 'expo-router';
import { Clock, FileX, UserX } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Screen } from '@/components/ui/screen';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';

export default function ApplicationStatus() {
  const router = useRouter();
  const colors = useThemeColors();
  const { broker, signOut, refreshContext } = useAuth();
  const status = broker?.application_status ?? 'none';

  const Icon = status === 'pending' ? Clock : status === 'rejected' ? FileX : UserX;
  const iconColor = status === 'rejected' ? colors.danger : status === 'pending' ? colors.warning : colors.ink.muted;

  const title =
    status === 'pending'
      ? 'Application Under Review'
      : status === 'rejected'
        ? 'Application Not Approved'
        : 'No Broker Account Found';

  return (
    <Screen>
      <View className="flex-1 justify-center gap-6 px-6">
        <View className="items-center gap-4">
          <View className="h-20 w-20 items-center justify-center rounded-full bg-brand-tint">
            <Icon size={38} color={iconColor} strokeWidth={1.75} />
          </View>
          <Heading level="h2" className="text-center">
            {title}
          </Heading>
        </View>

        {status === 'pending' ? (
          <Card className="gap-2">
            {broker?.application_reference ? (
              <Row label="Reference" value={broker.application_reference} />
            ) : null}
            {broker?.member_since ? <Row label="Submitted" value={formatDate(broker.member_since)} /> : null}
            <Body muted className="mt-2 leading-6">
              Your application is being reviewed by the GezaLink team in your SubCity. You&apos;ll be
              notified by SMS once a decision is made.
            </Body>
          </Card>
        ) : status === 'rejected' ? (
          <Card className="gap-2">
            <Caption className="font-semibold text-ink-secondary">Reason</Caption>
            <Body className="leading-6">
              {broker?.application_reason ?? 'Your application did not meet the requirements.'}
            </Body>
            <Body muted className="mt-1">
              You may revise and resubmit your application.
            </Body>
          </Card>
        ) : (
          <Card>
            <Body muted className="leading-6">
              This phone number isn&apos;t linked to an approved broker account. Apply to become a
              GezaLink broker to get started.
            </Body>
          </Card>
        )}

        <View className="gap-3">
          {status === 'rejected' || status === 'none' ? (
            <Button label={status === 'none' ? 'Apply to Become a Broker' : 'Reapply'} onPress={() => router.push('/apply')} />
          ) : (
            <Button label="Refresh Status" variant="secondary" onPress={() => refreshContext()} />
          )}
          <Button label="Log Out" variant="ghost" onPress={() => signOut()} />
        </View>
      </View>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      <Caption className="font-semibold text-ink">{value}</Caption>
    </View>
  );
}
