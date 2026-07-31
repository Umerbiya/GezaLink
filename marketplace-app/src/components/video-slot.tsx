import { Film, Play, Upload, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';

import { VideoPlayer } from '@/components/video-player';
import { Body, Caption } from '@/components/ui/typography';
import {
  deleteListingVideo,
  pickVideo,
  uploadListingVideo,
  videoUrl,
  type ListingVideo,
} from '@/services/supabase/video-upload';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * Single optional video for a listing — the owner-form twin of partner-app's
 * VideoSlot. Upload is immediate on pick (independent of the form's Save button,
 * since a video row is its own listing_media record), so it requires a saved
 * listing: for an unsaved (new) listing it shows a "Save listing first" hint.
 * Thumbnail-first, tap-to-play, no autoplay.
 */
export function VideoSlot({
  listingId,
  value,
  onChange,
}: {
  listingId: string | null;
  value: ListingVideo | null;
  onChange: (video: ListingVideo | null) => void;
}) {
  const colors = useThemeColors();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);

  const add = async () => {
    if (!listingId) return;
    const asset = await pickVideo();
    if (!asset) return;

    setUploading(true);
    setProgress(0);
    const result = await uploadListingVideo(listingId, asset.uri, setProgress);
    setUploading(false);

    if ('error' in result) {
      Alert.alert(errorTitle(result.error.kind), result.error.message);
      return;
    }
    onChange({ id: result.mediaId, storage_url: '', status: 'ready' });
  };

  const remove = async () => {
    if (!value) return;
    const prev = value;
    onChange(null);
    setPlaying(false);
    try {
      await deleteListingVideo(prev.id);
    } catch {
      // Server-side delete failed — restore local state so the owner isn't left
      // thinking the video is gone when it isn't.
      onChange(prev);
    }
  };

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Body className="text-[14px] font-semibold">Video (optional)</Body>
        <Caption>1 max · MP4/WebM · up to 50MB</Caption>
      </View>

      {!listingId ? (
        <View className="h-24 w-24 items-center justify-center gap-1 rounded-field border border-dashed border-card-border bg-card-bg opacity-60">
          <Film size={20} color={colors.ink.muted} strokeWidth={2} />
          <Caption className="px-1 text-center text-[10px]">Save listing first</Caption>
        </View>
      ) : uploading ? (
        <View className="h-24 w-24 items-center justify-center gap-1 rounded-field border border-brand-primary bg-card-bg">
          <ActivityIndicator color={colors.brand.primary} />
          <Caption className="text-[11px]">{Math.round(progress * 100)}%</Caption>
        </View>
      ) : value && value.status !== 'failed' ? (
        <View className="gap-2">
          <View className="relative h-24 w-24">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Play video"
              onPress={() => setPlaying((p) => !p)}
              className="h-24 w-24 items-center justify-center rounded-field bg-ink"
            >
              <Play size={24} color={colors.white} strokeWidth={2.4} fill={colors.white} />
              <View className="absolute bottom-1 left-1 rounded-pill bg-brand-primary px-2 py-0.5">
                <Caption className="text-[10px] font-semibold text-white">Video</Caption>
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Remove video"
              onPress={remove}
              hitSlop={6}
              className="absolute -right-1.5 -top-1.5 h-6 w-6 items-center justify-center rounded-full bg-ink"
            >
              <X size={14} color={colors.white} strokeWidth={2.5} />
            </Pressable>
          </View>
          {/* Lazy-mounted: no bytes are fetched until the owner taps play. */}
          {playing ? (
            (() => {
              const url = videoUrl(value.storage_url);
              return url ? (
                <VideoPlayer uri={url} />
              ) : (
                <Caption className="text-danger">Video preview isn&apos;t available yet.</Caption>
              );
            })()
          ) : null}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add video"
          onPress={add}
          className="h-24 w-24 items-center justify-center gap-1 rounded-field border border-dashed border-card-border bg-card-bg"
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <Upload size={22} color={colors.brand.primary} strokeWidth={2} />
          <Caption className="font-semibold">Add video</Caption>
        </Pressable>
      )}
    </View>
  );
}

function errorTitle(kind: string): string {
  switch (kind) {
    case 'file_too_large':
      return 'Video too large';
    case 'unsupported_format':
      return 'Unsupported format';
    case 'video_already_exists':
      return 'Video already added';
    case 'network':
      return 'Upload failed';
    default:
      return 'Something went wrong';
  }
}
