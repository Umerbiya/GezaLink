import { Image } from 'expo-image';
import { Camera, ImagePlus, X } from 'lucide-react-native';
import { Alert, Pressable, View } from 'react-native';

import { Body, Caption } from '@/components/ui/typography';
import {
  MAX_PHOTOS,
  pickFromLibrary,
  takePhoto,
  type LocalPhoto,
} from '@/services/supabase/media-upload';
import { useThemeColors } from '@/theme/use-theme-colors';

function AddTile({
  icon,
  label,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="h-24 w-24 items-center justify-center gap-1 rounded-field border border-dashed border-card-border bg-card-bg"
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      {icon}
      <Caption className="font-semibold">{label}</Caption>
    </Pressable>
  );
}

export interface PhotoPickerProps {
  photos: LocalPhoto[];
  onChange: (next: LocalPhoto[]) => void;
}

/** Grid of selected listing photos with add-from-library / take-photo actions. */
export function PhotoPicker({ photos, onChange }: PhotoPickerProps) {
  const colors = useThemeColors();
  const remaining = MAX_PHOTOS - photos.length;

  const addFromLibrary = async () => {
    if (remaining <= 0) {
      Alert.alert('Photo limit reached', `You can add up to ${MAX_PHOTOS} photos.`);
      return;
    }
    const picked = await pickFromLibrary(remaining);
    if (picked.length) onChange([...photos, ...picked].slice(0, MAX_PHOTOS));
  };

  const addFromCamera = async () => {
    if (remaining <= 0) {
      Alert.alert('Photo limit reached', `You can add up to ${MAX_PHOTOS} photos.`);
      return;
    }
    const photo = await takePhoto();
    if (photo) onChange([...photos, photo].slice(0, MAX_PHOTOS));
  };

  const remove = (uri: string) => onChange(photos.filter((p) => p.uri !== uri));

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Body className="text-[14px] font-semibold">Photos</Body>
        <Caption>
          {photos.length}/{MAX_PHOTOS}
        </Caption>
      </View>

      <View className="flex-row flex-wrap gap-2">
        {photos.map((p, i) => (
          <View key={p.uri} className="relative">
            <Image
              source={{ uri: p.uri }}
              style={{ width: 96, height: 96, borderRadius: 14 }}
              contentFit="cover"
              alt={i === 0 ? 'Selected photo (cover)' : `Selected photo ${i + 1}`}
            />
            {i === 0 ? (
              <View className="absolute bottom-1 left-1 rounded-pill bg-brand-primary px-2 py-0.5">
                <Caption className="text-[10px] font-semibold text-white">Cover</Caption>
              </View>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Remove photo"
              onPress={() => remove(p.uri)}
              hitSlop={6}
              className="absolute -right-1.5 -top-1.5 h-6 w-6 items-center justify-center rounded-full bg-ink"
            >
              <X size={14} color={colors.white} strokeWidth={2.5} />
            </Pressable>
          </View>
        ))}

        {remaining > 0 ? (
          <>
            <AddTile
              icon={<ImagePlus size={22} color={colors.brand.primary} strokeWidth={2} />}
              label="Library"
              onPress={() => void addFromLibrary()}
            />
            <AddTile
              icon={<Camera size={22} color={colors.brand.primary} strokeWidth={2} />}
              label="Camera"
              onPress={() => void addFromCamera()}
            />
          </>
        ) : null}
      </View>
      <Caption>The first photo is used as the listing cover.</Caption>
    </View>
  );
}
