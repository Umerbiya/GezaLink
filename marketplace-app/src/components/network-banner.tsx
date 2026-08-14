import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Caption } from '@/components/ui/typography';
import { useNetwork } from '@/providers/network-provider';

/** Thin top banner shown while the device is offline (D2). Reads from the single
 * app-wide `NetworkProvider` so it stays in sync with the same state every other
 * screen retries against — see `network-provider.tsx` for why that matters. */
export function NetworkBanner() {
  const { status } = useNetwork();
  const insets = useSafeAreaInsets();

  if (status === 'online') return null;

  const message =
    status === 'no-connection'
      ? "You're offline — showing saved listings"
      : 'No internet connection — showing saved listings';

  return (
    <View
      style={{ paddingTop: insets.top + 6 }}
      className="absolute left-0 right-0 top-0 z-50 items-center bg-ink pb-2"
    >
      <Caption className="text-white">{message}</Caption>
    </View>
  );
}
