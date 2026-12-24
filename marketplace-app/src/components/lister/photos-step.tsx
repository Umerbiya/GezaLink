import { Image } from 'expo-image';
import { Camera, Sparkles, ChevronLeft, ChevronRight, ImagePlus, Star, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';

import { Section } from '@/components/lister/form-bits';
import { VideoSlot } from '@/components/video-slot';
import { Body, Caption } from '@/components/ui/typography';
import { listingErrorMessage } from '@/lib/listing-errors';
import { LIMITS, moveId, photoHint, type PhotoHintKind } from '@/lib/listing-wizard';
import { takeRecovered } from '@/lib/pending-capture';
import { resolveMediaUrl } from '@/lib/media-url';
import { useTranslation } from '@/providers/locale-provider';
import {
  deleteListingMedia,
  listListingMedia,
  setListingMediaOrder,
  setPrimaryListingMedia,
  type ListingMedia,
} from '@/services/api/my-listings-repo';
import { pickFromLibrary, recoveredPhotos, takePhoto, uploadListingPhoto, type LocalPhoto } from '@/services/api/media-upload';
import { useThemeColors } from '@/theme/use-theme-colors';

function AddTile({ icon, label, onPress, disabled }: { icon: React.ReactNode; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className="h-24 w-24 items-center justify-center gap-1 rounded-field border border-dashed border-card-border bg-card-bg"
      style={({ pressed }) => ({ opacity: disabled ? 0.4 : pressed ? 0.7 : 1 })}
    >
      {icon}
      <Caption className="font-semibold">{label}</Caption>
    </Pressable>
  );
}

/**
 * Step 5: photos and the one optional video. Photos are uploaded as they are picked (straight to R2 through a presigned PUT, then
 * attached through `listings.addMedia`), so this step needs the draft to exist; the first photo becomes the cover. A photo that
 * is small or tall is flagged, never refused: the server's own image-quality check says what it thinks at review.
 */
export function PhotosStep({
  listingId,
  media,
  onMediaChange,
  photoError,
  canReplaceVideo = false,
}: {
  listingId: string | null;
  media: ListingMedia[];
  onMediaChange: (next: ListingMedia[]) => void;
  /** The "add at least N photos" message from `validateStep`, once the lister tried to continue. */
  photoError?: string;
  /** The listing is published (live, under offer or paused): a replacement video waits for review beside the live one. */
  canReplaceVideo?: boolean;
}) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  // Hints are known only while the photo is on the device, so they live for this visit to the step.
  const [hints, setHints] = useState<Record<string, PhotoHintKind>>({});

  const images = media.filter((m) => m.media_type === 'image');
  // On a published listing a replacement waits for a moderator beside the live video (one of each at most).
  const videos = media.filter((m) => m.media_type === 'video' && m.status !== 'failed');
  const liveVideo = videos.find((m) => !m.awaiting_review) ?? null;
  const waitingVideo = videos.find((m) => m.awaiting_review) ?? null;
  const video = liveVideo ?? waitingVideo;
  const replacement = liveVideo ? waitingVideo : null;
  const toVideo = (m: ListingMedia | null) =>
    m ? { id: m.id, storage_url: m.storage_url, status: m.status, awaiting_review: m.awaiting_review } : null;
  const remaining = LIMITS.maxPhotos - images.length;

  const reload = async () => {
    if (listingId) onMediaChange(await listListingMedia(listingId));
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(undefined);
    try {
      await work();
    } catch (err) {
      setMessage(listingErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const upload = (photos: LocalPhoto[]) =>
    run(async () => {
      if (!listingId) return;
      const found: Record<string, PhotoHintKind> = {};
      let failure: unknown;
      for (const [i, photo] of photos.entries()) {
        try {
          const added = await uploadListingPhoto(listingId, photo, images.length === 0 && i === 0, images.length + i);
          if (photo.width && photo.height) found[added.id] = photoHint(photo.width, photo.height);
        } catch (err) {
          failure = err;
          break;
        }
      }
      setHints((h) => ({ ...h, ...found }));
      await reload();
      if (failure) throw failure;
    });

  // a shot taken while Android had killed the app (`lib/pending-capture.ts`)
  useEffect(() => {
    if (!listingId) return;
    const assets = takeRecovered('listing', listingId);
    if (assets) void recoveredPhotos(assets).then(upload);
    // once, when the step first has its listing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]);

  const fromLibrary = () => {
    if (remaining <= 0) return setMessage(t('wizard.photos.limit', { max: LIMITS.maxPhotos }));
    void (async () => {
      const picked = await pickFromLibrary(remaining);
      if (picked.length) await upload(picked.slice(0, remaining));
    })();
  };

  const fromCamera = () => {
    if (remaining <= 0) return setMessage(t('wizard.photos.limit', { max: LIMITS.maxPhotos }));
    void (async () => {
      if (!listingId) return;
      const photo = await takePhoto(listingId);
      if (photo) await upload([photo]);
    })();
  };

  const move = (id: string, delta: -1 | 1) =>
    run(async () => {
      if (!listingId) return;
      const ids = images.map((m) => m.id);
      const next = moveId(ids, id, delta);
      if (next.join() === ids.join()) return;
      const reordered = await setListingMediaOrder(listingId, next);
      onMediaChange(reordered);
    });

  const makeCover = (id: string) =>
    run(async () => {
      if (!listingId) return;
      onMediaChange(await setPrimaryListingMedia(listingId, id));
    });

  const remove = (id: string) =>
    Alert.alert(t('wizard.photos.removeConfirm'), undefined, [
      { text: t('lister.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () =>
          void run(async () => {
            if (!listingId) return;
            await deleteListingMedia(listingId, id);
            await reload();
          }),
      },
    ]);

  if (!listingId) {
    return (
      <Section icon={<Sparkles size={18} color={colors.brand.primary} strokeWidth={2} />} title={t('wizard.step.photosVideo')} hint={t('wizard.hint.photosVideo')}>
        <Caption>{t('wizard.photos.needDraft')}</Caption>
      </Section>
    );
  }

  return (
    <Section icon={<Sparkles size={18} color={colors.brand.primary} strokeWidth={2} />} title={t('wizard.step.photosVideo')} hint={t('wizard.hint.photosVideo')}>
      <View className="flex-row items-center justify-between">
        <Body className="text-[14px] font-semibold">{t('wizard.photos.title')}</Body>
        <Caption>{t('wizard.photos.count', { count: images.length, max: LIMITS.maxPhotos })}</Caption>
      </View>

      <View className="flex-row flex-wrap gap-3">
        {images.map((m, i) => {
          const hint = hints[m.id];
          return (
            <View key={m.id} className="w-24 gap-1">
              <View className="relative">
                <Image
                  source={{ uri: resolveMediaUrl(m.storage_url) ?? m.storage_url }}
                  style={{ width: 96, height: 96, borderRadius: 14 }}
                  contentFit="cover"
                  alt={t('wizard.photos.removeA11y', { n: i + 1 })}
                />
                {m.is_primary ? (
                  <View className="absolute bottom-1 left-1 rounded-pill bg-brand-primary px-2 py-0.5">
                    <Caption className="text-[10px] font-semibold text-white">{t('wizard.photos.cover')}</Caption>
                  </View>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('wizard.photos.removeA11y', { n: i + 1 })}
                  disabled={busy}
                  onPress={() => remove(m.id)}
                  hitSlop={6}
                  className="absolute -right-1.5 -top-1.5 h-6 w-6 items-center justify-center rounded-full bg-ink"
                >
                  <X size={14} color={colors.white} strokeWidth={2.5} />
                </Pressable>
              </View>
              <View className="flex-row items-center justify-between">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('wizard.photos.earlierA11y', { n: i + 1 })}
                  disabled={busy || i === 0}
                  onPress={() => move(m.id, -1)}
                  hitSlop={6}
                  style={{ opacity: i === 0 ? 0.25 : 1 }}
                >
                  <ChevronLeft size={20} color={colors.ink.secondary} strokeWidth={2.2} />
                </Pressable>
                {!m.is_primary ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('wizard.photos.makeCoverA11y', { n: i + 1 })}
                    disabled={busy}
                    onPress={() => makeCover(m.id)}
                    hitSlop={6}
                  >
                    <Star size={18} color={colors.brand.primary} strokeWidth={2.2} />
                  </Pressable>
                ) : (
                  <View />
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('wizard.photos.laterA11y', { n: i + 1 })}
                  disabled={busy || i === images.length - 1}
                  onPress={() => move(m.id, 1)}
                  hitSlop={6}
                  style={{ opacity: i === images.length - 1 ? 0.25 : 1 }}
                >
                  <ChevronRight size={20} color={colors.ink.secondary} strokeWidth={2.2} />
                </Pressable>
              </View>
              {hint === 'small' ? <Caption className="text-[11px] text-gold">{t('wizard.photos.hintSmall', { n: i + 1 })}</Caption> : null}
              {hint === 'portrait' ? <Caption className="text-[11px] text-gold">{t('wizard.photos.hintPortrait', { n: i + 1 })}</Caption> : null}
            </View>
          );
        })}

        {remaining > 0 ? (
          <>
            <AddTile disabled={busy} icon={<ImagePlus size={22} color={colors.brand.primary} strokeWidth={2} />} label={t('wizard.photos.library')} onPress={fromLibrary} />
            <AddTile disabled={busy} icon={<Camera size={22} color={colors.brand.primary} strokeWidth={2} />} label={t('wizard.photos.camera')} onPress={fromCamera} />
          </>
        ) : null}
      </View>

      {busy ? (
        <View className="flex-row items-center gap-2">
          <ActivityIndicator color={colors.brand.primary} />
          <Caption>{t('wizard.photos.uploading')}</Caption>
        </View>
      ) : null}
      {images.length > 0 ? <Caption>{t('wizard.photos.coverHint')}</Caption> : null}
      {photoError ? <Caption className="text-danger">{photoError}</Caption> : null}
      {message ? <Caption className="text-danger">{message}</Caption> : null}

      <VideoSlot
        listingId={listingId}
        value={toVideo(video)}
        replacement={toVideo(replacement)}
        canReplace={canReplaceVideo}
        onChange={() => void reload()}
      />
    </Section>
  );
}
