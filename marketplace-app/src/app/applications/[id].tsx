import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Calendar, Check, Clock, MapPin } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { getApplicationStatusMeta } from '@/lib/application-status';
import { cn } from '@/lib/cn';
import { addDays, formatRelativeTime, formatShortDate, relativeDayLabel, toISODate } from '@/lib/date';
import { formatPrice } from '@/lib/format';
import { useApplications } from '@/providers/applications-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

interface TimelineStep {
  title: string;
  time?: string;
  done: boolean;
}

function Timeline({ steps }: { steps: TimelineStep[] }) {
  const colors = useThemeColors();
  return (
    <View className="gap-0">
      {steps.map((step, i) => {
        const last = i === steps.length - 1;
        return (
          <View key={step.title} className="flex-row gap-3">
            <View className="items-center">
              <View
                className={cn(
                  'h-5 w-5 items-center justify-center rounded-full',
                  step.done ? 'bg-brand-primary' : 'border-2 border-card-border bg-card-bg',
                )}
              >
                {step.done ? <Check size={12} color={colors.white} strokeWidth={3} /> : null}
              </View>
              {!last ? (
                <View className={cn('w-0.5 flex-1', step.done ? 'bg-brand-primary' : 'bg-card-border')} />
              ) : null}
            </View>
            <View className={cn('flex-1', !last && 'pb-5')}>
              <Body className={cn('text-[14px]', step.done ? 'font-semibold' : 'text-ink-muted')}>
                {step.title}
              </Body>
              {step.time ? <Caption className="mt-0.5">{step.time}</Caption> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export default function ApplicationDetailScreen() {
  const colors = useThemeColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { getApplication, requestShowing, confirmShowing, cancelShowing } = useApplications();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const app = typeof id === 'string' ? getApplication(id) : undefined;

  const dateOptions = useMemo(() => {
    const today = new Date();
    return Array.from({ length: 6 }, (_, i) => {
      const d = addDays(today, i);
      const iso = toISODate(d);
      return { iso, label: relativeDayLabel(d), sub: formatShortDate(iso) };
    });
  }, []);

  if (!app) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-neutral-bg p-8">
        <Body className="font-semibold">Application not found</Body>
        <Button label="Go back" variant="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const meta = getApplicationStatusMeta(app);
  const showing = app.showing;

  const steps: TimelineStep[] = [
    { title: 'Application submitted', time: formatRelativeTime(app.submittedAt), done: true },
    {
      title: 'Contact details unlocked',
      time: formatRelativeTime(app.submittedAt),
      done: app.contactUnlocked,
    },
    ...(showing
      ? [
          {
            title: `Showing requested for ${formatShortDate(showing.preferredDate)}`,
            time: formatRelativeTime(showing.requestedAt),
            done: true,
          },
          {
            title: 'You confirmed your availability',
            time: showing.confirmedAt ? formatRelativeTime(showing.confirmedAt) : undefined,
            done: showing.clientConfirmed,
          },
          { title: 'Agent confirms the showing', done: showing.ownerConfirmed },
        ]
      : [{ title: 'Awaiting agent review', done: app.status !== 'pending' }]),
  ];

  const handleCancel = () => {
    Alert.alert('Cancel showing', 'Cancel your showing request for this property?', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Cancel showing', style: 'destructive', onPress: () => cancelShowing(app.id) },
    ]);
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">Application</Heading>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 20 }}>
        {/* Listing summary */}
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/listing/[id]', params: { id: app.listingId } })}
          className="flex-row items-center gap-3 rounded-card border border-card-border bg-card-bg p-3"
          style={({ pressed }) => (pressed ? { opacity: 0.9 } : undefined)}
        >
          <Image
            source={{ uri: app.listingImage }}
            style={{ width: 72, height: 72, borderRadius: 14 }}
            contentFit="cover"
            transition={150}
          />
          <View className="flex-1 gap-1">
            <Body className="font-semibold" numberOfLines={2}>
              {app.listingTitle}
            </Body>
            <View className="flex-row items-center gap-1">
              <MapPin size={13} color={colors.ink.muted} strokeWidth={2} />
              <Caption>
                {app.subcity}, {app.city}
              </Caption>
            </View>
            <Caption className="font-semibold text-brand-dark">
              {formatPrice(app.price, app.priceUnit)}
            </Caption>
          </View>
        </Pressable>

        {/* Status */}
        <View className="flex-row items-center justify-between">
          <Heading level="h3">Status</Heading>
          <Badge tone={meta.tone} label={meta.label} />
        </View>

        {/* Timeline */}
        <View className="rounded-card border border-card-border bg-card-bg p-4">
          <Timeline steps={steps} />
        </View>

        {/* Showing */}
        {showing ? (
          <View className="gap-3">
            <Heading level="h3">Your showing</Heading>
            <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
              <View className="flex-row items-center gap-2">
                <Calendar size={18} color={colors.brand.primary} strokeWidth={2} />
                <Body className="font-semibold">{formatShortDate(showing.preferredDate)}</Body>
              </View>

              <View className="gap-2">
                <View className="flex-row items-center gap-2">
                  {showing.clientConfirmed ? (
                    <Check size={16} color={colors.brand.primary} strokeWidth={2.5} />
                  ) : (
                    <Clock size={16} color={colors.ink.muted} strokeWidth={2} />
                  )}
                  <Caption className={showing.clientConfirmed ? 'text-ink' : undefined}>
                    {showing.clientConfirmed ? 'You confirmed your availability' : 'Awaiting your confirmation'}
                  </Caption>
                </View>
                <View className="flex-row items-center gap-2">
                  {showing.ownerConfirmed ? (
                    <Check size={16} color={colors.brand.primary} strokeWidth={2.5} />
                  ) : (
                    <Clock size={16} color={colors.ink.muted} strokeWidth={2} />
                  )}
                  <Caption>
                    {showing.ownerConfirmed ? 'Agent confirmed the showing' : 'Awaiting agent confirmation'}
                  </Caption>
                </View>
              </View>

              <View className="flex-row gap-3">
                {!showing.clientConfirmed ? (
                  <Button
                    label="Confirm availability"
                    className="flex-1"
                    onPress={() => confirmShowing(app.id)}
                  />
                ) : null}
                <Button
                  label="Cancel"
                  variant="ghost"
                  className={showing.clientConfirmed ? 'flex-1' : undefined}
                  onPress={handleCancel}
                />
              </View>
            </View>
          </View>
        ) : (
          <View className="gap-3">
            <Heading level="h3">Schedule a showing</Heading>
            <Body muted className="text-[14px] leading-[20px]">
              Pick a day that works and we&apos;ll request a visit with the agent.
            </Body>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 10 }}
            >
              {dateOptions.map((opt) => {
                const active = selectedDate === opt.iso;
                return (
                  <Pressable
                    key={opt.iso}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setSelectedDate(opt.iso)}
                    className={cn(
                      'w-20 items-center gap-0.5 rounded-field border py-3',
                      active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
                    )}
                  >
                    <Body className={cn('text-[13px] font-semibold', active ? 'text-white' : 'text-ink')}>
                      {opt.label}
                    </Body>
                    <Caption className={active ? 'text-white/80' : undefined}>
                      {opt.sub.replace(/^\w+,\s/, '')}
                    </Caption>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Button
              label="Request showing"
              size="lg"
              disabled={!selectedDate}
              onPress={() => {
                if (selectedDate) requestShowing(app.id, selectedDate);
              }}
            />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
