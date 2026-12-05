import { useLocalSearchParams, useRouter } from 'expo-router';
import { ExternalLink } from 'lucide-react-native';
import { Alert, Linking, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * Terms and privacy (S6.4). The app used to carry its own copy of both, written for the v1 brokerage ("local brokers", "SubCity offices",
 * "broker of record") and out of step with the web after S6.3 rewrote them for posting fees, boosts, plans, messaging, phone reveal and
 * retention. Two copies of a legal text drift, so the app has none: this screen opens the portal's page in the person's language, which is
 * the only place the words are edited and reviewed (S6.3 deviation 5: the drafts still need a lawyer).
 */
export default function LegalScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { t, locale } = useTranslation();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const showTerms = tab === 'terms';

  const open = () => {
    const page = showTerms ? 'terms' : 'privacy';
    Linking.openURL(`${appConfig.supportWebsite}/${locale}/company/${page}`).catch(() => Alert.alert(t('about.linkError')));
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={showTerms ? t('legal.termsTitle') : t('legal.privacyTitle')} onBack={() => router.back()} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 16 }}>
        <View className="gap-2 rounded-card border border-card-border bg-card-bg p-4">
          <Body className="font-semibold">{showTerms ? t('legal.termsTitle') : t('legal.privacyTitle')}</Body>
          <Caption className="leading-[18px]">{t('legal.webNote')}</Caption>
          <View className="pt-2">
            <Button
              label={t('legal.openWeb')}
              onPress={open}
              fullWidth
              rightIcon={<ExternalLink size={18} color={colors.white} strokeWidth={2.2} />}
            />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
