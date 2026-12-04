import { Image } from 'expo-image';
import { View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { resolveMediaUrl } from '@/lib/media-url';

/** The other person's photo, or two letters when there is none. A storage key resolves to the media CDN. */
export function PersonAvatar({ name, avatar, size = 44 }: { name: string; avatar: string | null; size?: number }) {
  const uri = avatar ? resolveMediaUrl(avatar) : null;
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2 }} className="items-center justify-center overflow-hidden bg-brand-light">
      {uri ? (
        <Image source={{ uri }} style={{ width: size, height: size }} contentFit="cover" accessibilityIgnoresInvertColors />
      ) : (
        <Caption className="font-semibold text-brand-primary">{letters}</Caption>
      )}
    </View>
  );
}
