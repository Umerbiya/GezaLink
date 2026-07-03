import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { ArrowLeft, ChevronRight, ClipboardList } from 'lucide-react-native';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AnimatedItem } from '@/components/ui/animated-item';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { getApplicationStatusMeta } from '@/lib/application-status';
import { formatRelativeTime } from '@/lib/date';
import { formatPrice } from '@/lib/format';
import { useApplications } from '@/providers/applications-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { Application } from '@/types/application';

function ApplicationRow({ app, onPress }: { app: Application; onPress: () => void }) {
  const colors = useThemeColors();
  const meta = getApplicationStatusMeta(app);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-card border border-card-border bg-card-bg p-3"
      style={({ pressed }) => (pressed ? { opacity: 0.9 } : undefined)}
    >
      <Image
        source={{ uri: app.listingImage }}
        style={{ width: 64, height: 64, borderRadius: 12 }}
        contentFit="cover"
        transition={150}
      />
      <View className="flex-1 gap-1">
        <Body className="font-semibold" numberOfLines={1}>
          {app.listingTitle}
        </Body>
        <Caption numberOfLines={1}>
          {app.subcity}, {app.city} · {formatPrice(app.price, app.priceUnit)}
        </Caption>
        <View className="mt-0.5 flex-row items-center gap-2">
          <Badge tone={meta.tone} label={meta.label} />
          <Caption>{formatRelativeTime(app.submittedAt)}</Caption>
        </View>
      </View>
      <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />
    </Pressable>
  );
}

export default function ApplicationsScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { applications, hydrated } = useApplications();

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">My Applications</Heading>
      </View>

      {hydrated && applications.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <ClipboardList size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Body className="text-center font-semibold">No applications yet</Body>
          <Caption className="text-center leading-[17px]">
            When you contact an agent on a high-value listing, your application appears here so you
            can track it.
          </Caption>
          <Button label="Browse listings" className="mt-1" onPress={() => router.push('/')} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, gap: 12 }}
        >
          <Caption>
            {applications.length} {applications.length === 1 ? 'application' : 'applications'}
          </Caption>
          {applications.map((app, i) => (
            <AnimatedItem key={app.id} index={i}>
              <ApplicationRow
                app={app}
                onPress={() =>
                  router.push({ pathname: '/applications/[id]', params: { id: app.id } })
                }
              />
            </AnimatedItem>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
