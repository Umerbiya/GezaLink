import * as Updates from 'expo-updates';
import { RefreshCw } from 'lucide-react-native';
import React, { useState } from 'react';
import { Linking, Platform, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Body, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import { isUpdateRequired } from '@/lib/version';
import { useThemeColors } from '@/providers/theme-provider';

/**
 * Phase 8 forced-update gate (migration plan §8.4). Blocking, additive —
 * `_layout.tsx`'s `NavigationGate` routes here whenever
 * `GET /v1/config/min-version?app=partner` reports this install is below the
 * server's minimum version, before any auth/onboarding routing runs.
 *
 * No store link yet (this app isn't in a store) — "Check Again" is the only
 * action, matching a build distributed by direct install/EAS Update until
 * then.
 */
export default function UpdateRequired() {
  const colors = useThemeColors();
  const [checking, setChecking] = useState(false);

  const checkAgain = async () => {
    setChecking(true);
    const stillRequired = await isUpdateRequired();
    if (!stillRequired) {
      // `_layout.tsx`'s `updateRequired` state lives above this screen and
      // only runs its check once on mount — a full JS reload is the simplest
      // way to re-run it (and every other init effect) cleanly, and this
      // screen is only ever reached in the rare case an install really is
      // behind, so the extra reload cost here is fine. No-ops on web, where
      // `expo-updates` isn't available.
      if (Platform.OS !== 'web') {
        await Updates.reloadAsync().catch(() => {});
      }
    }
    setChecking(false);
  };

  return (
    <Screen edges="top">
      <View className="flex-1 items-center justify-center gap-4 px-8">
        <View className="h-16 w-16 items-center justify-center rounded-[20px] bg-brand-tint">
          <RefreshCw size={28} color={colors.brand.primary} strokeWidth={2} />
        </View>
        <Heading level="h2" className="text-center">
          Update Required
        </Heading>
        <Body muted className="text-center">
          A newer version of GezaLink Partner is required to continue. Please update the app, then
          reopen it.
        </Body>
        <Button label="Check Again" size="lg" loading={checking} onPress={checkAgain} />
        <Body
          muted
          className="text-center text-[12px]"
          onPress={() => Linking.openURL(`mailto:${appConfig.supportEmail}`).catch(() => {})}
        >
          Trouble updating? Contact {appConfig.supportEmail}
        </Body>
      </View>
    </Screen>
  );
}
