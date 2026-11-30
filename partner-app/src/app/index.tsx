import { ArrowRightLeft } from 'lucide-react-native';
import React from 'react';
import { Linking, Platform, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Body, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { androidLinks, FALLBACK_URL, primaryLink } from '@/lib/sunset';
import { useI18n } from '@/providers/i18n-provider';
import { useThemeColors } from '@/providers/theme-provider';

/**
 * The only screen of the final GezaLink Partner release (v2 plan S1.2): the app has moved into the
 * main GezaLink app, and a broker signs in there with the same account.
 */
export default function Moved() {
  const { t } = useI18n();
  const colors = useThemeColors();
  const link = primaryLink(Platform.OS);

  const open = async () => {
    try {
      await Linking.openURL(link.url);
    } catch {
      // `market://` has no handler without the Play Store app; fall back to its web page.
      await Linking.openURL(link.kind === 'android' ? androidLinks().web : FALLBACK_URL).catch(() => {});
    }
  };

  return (
    <Screen edges="top">
      <View className="flex-1 items-center justify-center gap-4 px-8">
        <View className="h-16 w-16 items-center justify-center rounded-[20px] bg-brand-tint">
          <ArrowRightLeft size={28} color={colors.brand.primary} strokeWidth={2} />
        </View>
        <Heading level="h2" className="text-center">
          {t('sunset.title')}
        </Heading>
        <Body muted className="text-center">
          {t('sunset.body')}
        </Body>
        <Button
          label={link.kind === 'web' ? t('sunset.openWebsite') : t('sunset.openStore')}
          size="lg"
          onPress={open}
        />
        <Body
          muted
          className="text-center text-[12px]"
          onPress={() => Linking.openURL(`mailto:${appConfig.supportEmail}`).catch(() => {})}
        >
          {t('sunset.help', { email: appConfig.supportEmail })}
        </Body>
      </View>
    </Screen>
  );
}
