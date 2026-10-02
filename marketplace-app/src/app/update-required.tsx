import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Body, Heading } from '@/components/ui/typography';
import { apiClient } from '@/lib/api';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * Forced-update gate — migration plan §8.4's rollout requirement, and the one
 * screen-layer addition Phase 8 makes (everything else is service-layer only).
 *
 * On launch, compares the installed build's `app.json` `"version"` against
 * `GET /v1/config/min-version?app=marketplace` (guest-callable —
 * `apps/api/src/routes/v1/config.ts`). Below the floor → renders a full-screen,
 * un-dismissable "please update" block instead of `children`. The check is
 * fail-open: a network error, a malformed response, or the request simply not
 * having resolved yet all render `children` normally rather than blocking the
 * app on a config endpoint being reachable — the min-version floor is a
 * deliberate operator action to raise, never a thing that should itself become
 * an outage.
 */

/** `"major.minor.patch"` numeric-triple compare. No new dependency for a 3-number
 * compare — parses left to right, missing/non-numeric segments treated as 0. */
function isBelowMinVersion(installed: string, min: string): boolean {
  const toTriple = (v: string): [number, number, number] => {
    const parts = v.split('.').map((p) => Number.parseInt(p, 10));
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  };
  const [iMaj, iMin, iPatch] = toTriple(installed);
  const [mMaj, mMin, mPatch] = toTriple(min);
  if (iMaj !== mMaj) return iMaj < mMaj;
  if (iMin !== mMin) return iMin < mMin;
  return iPatch < mPatch;
}

const INSTALLED_VERSION = Constants.expoConfig?.version ?? '0.0.0';

const STORE_URL =
  Platform.OS === 'ios'
    ? 'itms-apps://apps.apple.com/'
    : 'https://play.google.com/store/apps';

export function UpdateGate({ children }: { children: ReactNode }) {
  const colors = useThemeColors();
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    let active = true;
    apiClient
      .request<{ min_version: string; latest_version: string }>('GET', '/config/min-version?app=marketplace')
      .then(({ data, error }) => {
        if (!active || error || !data?.min_version) return;
        if (isBelowMinVersion(INSTALLED_VERSION, data.min_version)) setBlocked(true);
      })
      .catch(() => {
        // Fail-open — see file header.
      });
    return () => {
      active = false;
    };
  }, []);

  if (!blocked) return <>{children}</>;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: colors.neutral.bg }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 }}>
        <Heading level="h2" className="text-center">
          Update required
        </Heading>
        <Body muted className="text-center">
          A newer version of Gezalink is required to continue. Please update the app from the store.
        </Body>
        <Button label="Open store" size="lg" onPress={() => void Linking.openURL(STORE_URL)} />
      </View>
    </SafeAreaView>
  );
}

export default UpdateGate;
