import { Film, Play, Upload, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';

import { VideoPlayer } from '@/components/video-player';
import { listingErrorMessage } from '@/lib/listing-errors';
import { useTranslation } from '@/providers/locale-provider';
import { Body, Caption } from '@/components/ui/typography';
import {
  deleteListingVideo,
  pickVideo,
  uploadListingVideo,
  videoUrl,
  type ListingVideo,
} from '@/services/api/video-upload';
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
  replacement = null,
  canReplace = false,
  onChange,
}: {
  listingId: string | null;
  /** The video seekers see (or, when there is no live one, the one waiting for review). */
  value: ListingVideo | null;
  /** A replacement waiting for a moderator beside the live `value`; seekers keep seeing `value` until it is approved. */
  replacement?: ListingVideo | null;
  /** The listing is published, so a new video may be added beside the live one. */
  canReplace?: boolean;
  onChange: (video: ListingVideo | null) => void;
}) {
  const colors = useThemeColors();
  const { t } = useTranslation();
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
      Alert.alert(t('wizard.video.errTitle'), listingErrorMessage({ message: errorCode(result.error.kind) }, t));
      return;
    }
    onChange({ id: result.mediaId, storage_url: '', status: 'ready' });
  };

  const cancelReplacement = async () => {
    if (!replacement) return;
    try {
      await deleteListingVideo(listingId as string, replacement.id);
    } finally {
      onChange(null); // the parent reloads the media either way
    }
  };

  const remove = async () => {
    if (!value) return;
    const prev = value;
    onChange(null);
    setPlaying(false);
    try {
      await deleteListingVideo(listingId as string, prev.id);
    } catch {
      // Server-side delete failed — restore local state so the owner isn't left
      // thinking the video is gone when it isn't.
      onChange(prev);
    }
  };

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Body className="text-[14px] font-semibold">{t('wizard.video.title')}</Body>
        <Caption>{t('wizard.video.limits')}</Caption>
      </View>

      {!listingId ? (
        <View className="h-24 w-24 items-center justify-center gap-1 rounded-field border border-dashed border-card-border bg-card-bg opacity-60">
          <Film size={20} color={colors.ink.muted} strokeWidth={2} />
          <Caption className="px-1 text-center text-[10px]">{t('wizard.video.saveFirst')}</Caption>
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
              accessibilityLabel={t('wizard.video.play')}
              onPress={() => setPlaying((p) => !p)}
              className="h-24 w-24 items-center justify-center rounded-field bg-ink"
            >
              <Play size={24} color={colors.white} strokeWidth={2.4} fill={colors.white} />
              <View className="absolute bottom-1 left-1 rounded-pill bg-brand-primary px-2 py-0.5">
                <Caption className="text-[10px] font-semibold text-white">{t('wizard.video.title')}</Caption>
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('wizard.video.remove')}
              onPress={remove}
              hitSlop={6}
              className="absolute -right-1.5 -top-1.5 h-6 w-6 items-center justify-center rounded-full bg-ink"
            >
              <X size={14} color={colors.white} strokeWidth={2.5} />
            </Pressable>
          </View>
          {/* A video on a published listing is shown to seekers only once a moderator approves the edit. */}
          {value.awaiting_review ? <Caption>{t('wizard.video.awaitingReview')}</Caption> : null}
          {/* The live video stays up while its replacement waits: say so, and let the lister take the replacement back. */}
          {replacement ? (
            <View className="gap-1">
              <Caption>{t('wizard.video.replacementWaiting')}</Caption>
              <Pressable accessibilityRole="button" onPress={cancelReplacement} hitSlop={6}>
                <Caption className="font-semibold text-brand-primary">{t('wizard.video.cancelReplacement')}</Caption>
              </Pressable>
            </View>
          ) : canReplace && !value.awaiting_review ? (
            <Pressable accessibilityRole="button" onPress={add} hitSlop={6}>
              <Caption className="font-semibold text-brand-primary">{t('wizard.video.replace')}</Caption>
            </Pressable>
          ) : null}
          {/* Lazy-mounted: no bytes are fetched until the owner taps play. */}
          {playing ? (
            (() => {
              const url = videoUrl(value.storage_url);
              return url ? (
                <VideoPlayer uri={url} />
              ) : (
                <Caption className="text-danger">{t('wizard.video.noPreview')}</Caption>
              );
            })()
          ) : null}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('wizard.video.add')}
          onPress={add}
          className="h-24 w-24 items-center justify-center gap-1 rounded-field border border-dashed border-card-border bg-card-bg"
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <Upload size={22} color={colors.brand.primary} strokeWidth={2} />
          <Caption className="font-semibold">{t('wizard.video.add')}</Caption>
        </Pressable>
      )}
    </View>
  );
}

/** The upload service's failure kinds are the error codes of the listing copy map, except the two that are not the lister's doing. */
function errorCode(kind: string): string {
  if (kind === 'network') return 'network_error';
  if (kind === 'server') return 'internal_error';
  return kind;
}
