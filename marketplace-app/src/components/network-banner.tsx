import { useNetworkState } from 'expo-network';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Caption } from '@/components/ui/typography';

/** Thin top banner shown when the device is offline (D2). */
export function NetworkBanner() {
  const net = useNetworkState();
  const insets = useSafeAreaInsets();
  const offline = net.isConnected === false || net.isInternetReachable === false;

  if (!offline) return null;

  return (
    <View
      style={{ paddingTop: insets.top + 6 }}
      className="absolute left-0 right-0 top-0 z-50 items-center bg-ink pb-2"
    >
      <Caption className="text-white">You&apos;re offline — showing saved listings</Caption>
    </View>
  );
}
