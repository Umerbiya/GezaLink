import { Film, Loader2, Play, Upload, X } from 'lucide-react-native';
import React, { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { VideoPlayer } from '@/components/video-player';
import { Caption } from '@/components/ui/typography';
import { useThemeColors } from '@/providers/theme-provider';
import { deleteListingVideo, pickVideo, uploadListingVideo, videoUrl } from '@/services/video-upload';
import type { ListingVideo } from '@/types';

/**
 * Single video slot for a listing — mirrors PhotoStrip's tile footprint
 * (84x84) so it sits naturally first in the same photo grid. Upload is
 * immediate on pick, same as PhotoStrip, independent of the form's Save
 * button, since a video row is its own listing_media record.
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
    const id = value.id;
    onChange(null);
    setPlaying(false);
    try {
      await deleteListingVideo(id);
    } catch {
      // Row deletion failed server-side — restore local state so the broker
      // isn't left thinking the video is gone when it isn't.
      onChange(value);
    }
  };

  if (!listingId) {
    return (
      <View className="h-[84px] w-[84px] items-center justify-center rounded-[12px] border border-dashed border-card-border bg-card-bg opacity-50">
        <Film size={18} color={colors.ink.muted} strokeWidth={2} />
        <Caption className="mt-1 px-1 text-center text-[9px]">Save first</Caption>
      </View>
    );
  }

  if (uploading) {
    return (
      <View className="h-[84px] w-[84px] items-center justify-center rounded-[12px] border border-brand-primary bg-card-bg">
        <Loader2 size={20} color={colors.brand.primary} strokeWidth={2} />
        <Caption className="mt-1 text-[10px]">{Math.round(progress * 100)}%</Caption>
      </View>
    );
  }

  if (value && value.status !== 'failed') {
    const url = videoUrl(value.storage_url);
    return (
      <View className="gap-2">
        <View className="relative">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Play video"
            onPress={() => setPlaying((p) => !p)}
            className="h-[84px] w-[84px] items-center justify-center rounded-[12px] bg-black/80"
          >
            <Play size={22} color="#fff" strokeWidth={2.4} />
          </Pressable>
          <View className="absolute bottom-1 left-1 rounded-badge bg-brand-primary px-1.5 py-0.5">
            <Caption className="text-[10px] font-bold text-white">Video</Caption>
          </View>
          <Pressable
            accessibilityLabel="Remove video"
            onPress={remove}
            className="absolute -right-1.5 -top-1.5 h-6 w-6 items-center justify-center rounded-full bg-danger"
          >
            <X size={13} color={colors.white} strokeWidth={3} />
          </Pressable>
        </View>
        {/* Lazy-mounted: no bytes are fetched until the broker taps play. */}
        {playing && url ? <VideoPlayer uri={url} /> : null}
        {playing && !url ? (
          <Caption className="text-danger">Video preview isn&apos;t available yet.</Caption>
        ) : null}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add video"
      onPress={add}
      className="h-[84px] w-[84px] items-center justify-center rounded-[12px] border border-dashed border-card-border bg-card-bg"
    >
      <Upload size={20} color={colors.ink.muted} strokeWidth={2} />
      <Caption className="mt-1 text-[10px]">Add video</Caption>
    </Pressable>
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
