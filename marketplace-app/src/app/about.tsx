import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { ArrowLeft, FileText, Globe, Mail, Phone, ShieldCheck } from 'lucide-react-native';
import { Alert, Linking, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';

function openLink(url: string, errorTitle: string, errorBody: string) {
  Linking.openURL(url).catch(() => Alert.alert(errorTitle, errorBody));
}

function LinkRow({
  icon: Icon,
  label,
  value,
  onPress,
}: {
  icon: IconComponent;
  label: string;
  value: string;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-card border border-card-border bg-card-bg p-4"
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
        <Icon size={16} color={colors.brand.primary} strokeWidth={2} />
      </View>
      <View className="flex-1">
        <Caption>{label}</Caption>
        <Body className="font-semibold text-[14px]">{value}</Body>
      </View>
    </Pressable>
  );
}

export default function AboutScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();

  const version = Constants.expoConfig?.version ?? '1.0.0';
  const buildNumber =
    Constants.expoConfig?.ios?.buildNumber ?? Constants.expoConfig?.android?.versionCode?.toString();
  const linkErrorTitle = t('about.linkError');
  const linkErrorBody = t('about.linkErrorBody');

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">{t('about.title')}</Heading>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 20 }}>
        {/* Brand mark + version */}
        <View className="items-center gap-3 rounded-card border border-card-border bg-card-bg p-6">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <Body className="text-[24px] font-bold text-brand-primary">G</Body>
          </View>
          <View className="items-center gap-0.5">
            <Heading level="h3">Gezalink</Heading>
            <Caption>
              {t('about.version', { version })}
              {buildNumber ? ` (${buildNumber})` : ''}
            </Caption>
          </View>
        </View>

        {/* Mission blurb */}
        <View className="gap-2">
          <Heading level="h3">{t('about.mission')}</Heading>
          <Body muted className="leading-[22px]">
            {t('about.missionBody')}
          </Body>
        </View>

        {/* Support */}
        <View className="gap-2">
          <Heading level="h3">{t('about.getInTouch')}</Heading>
          <LinkRow
            icon={Phone}
            label={t('about.callSupport')}
            value={appConfig.callCenterPhone}
            onPress={() => openLink(`tel:${appConfig.callCenterPhone}`, linkErrorTitle, linkErrorBody)}
          />
          <LinkRow
            icon={Mail}
            label={t('about.emailSupport')}
            value={appConfig.supportEmail}
            onPress={() => openLink(`mailto:${appConfig.supportEmail}`, linkErrorTitle, linkErrorBody)}
          />
          <LinkRow
            icon={Globe}
            label={t('about.website')}
            value={appConfig.supportWebsite.replace('https://', '')}
            onPress={() => openLink(appConfig.supportWebsite, linkErrorTitle, linkErrorBody)}
          />
        </View>

        {/* Legal shortcuts */}
        <View className="gap-2">
          <Heading level="h3">{t('about.legal')}</Heading>
          <LinkRow
            icon={ShieldCheck}
            label={t('about.readOur')}
            value={t('about.privacyPolicy')}
            onPress={() => router.push('/legal')}
          />
          <LinkRow
            icon={FileText}
            label={t('about.readOur')}
            value={t('about.termsConditions')}
            onPress={() => router.push({ pathname: '/legal', params: { tab: 'terms' } })}
          />
        </View>

        <Caption className="text-center">{t('about.footer')}</Caption>
      </ScrollView>
    </SafeAreaView>
  );
}
