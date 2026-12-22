import { useEvent } from 'expo';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Maximize2, Pause, Play, Video as VideoIcon } from 'lucide-react-native';
import { type ComponentType, type RefObject, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  ScrollView as GHScrollView,
} from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

import { MediaLightbox } from '@/components/media-lightbox';
import { IconButton } from '@/components/ui/icon-button';
import { cn } from '@/lib/cn';
import { posterUrlFor } from '@/lib/video-poster';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { MediaItem } from '@/types/media';

export interface ListingGalleryProps {
  images: string[];
  /** The listing's single video, if the owner/broker uploaded one — always shown first. */
  video?: string;
  height?: number;
}

const THUMB_W = 52;
const THUMB_H = 40;

/**
 * Product media gallery for the listing detail header: a full-bleed, swipeable carousel (the
 * hero) synced with a tappable thumbnail strip, plus a full-screen lightbox reachable by
 * double-tapping or dragging a slide upward. The video (when present) is always first, and its
 * `expo-video` player is created lazily — nothing is fetched until the user explicitly plays it —
 * then reused as-is inside the lightbox so play position survives the hand-off.
 */
export function ListingGallery({ images, video, height = 320 }: ListingGalleryProps) {
  const { width } = useWindowDimensions();
  const colors = useThemeColors();
  const [index, setIndex] = useState(0);
  const [videoActivated, setVideoActivated] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const heroRef = useRef<ScrollViewInstance>(null);

  // Poster frame for the idle video slot (uploaded alongside the video, best effort). When it is absent or fails to load the
  // listing's first photo stands in, as on the web, and only without photos is it the plain dark frame.
  const uploadedPoster = useMemo(() => posterUrlFor(video), [video]);
  const posterUri = uploadedPoster && !posterFailed ? uploadedPoster : (images[0] ?? null);

  const media: MediaItem[] = useMemo(() => {
    const items: MediaItem[] = video ? [{ id: 'video', kind: 'video', uri: video }] : [];
    return items.concat(images.map((uri, i) => ({ id: `img-${i}`, kind: 'image' as const, uri })));
  }, [video, images]);

  // A fresh player is constructed only when the (memoized) source string actually changes, so
  // this `setup` runs once for the null-source placeholder and once more — with `play()` — the
  // first time `videoActivated` flips true and a real source is supplied. That keeps the "no
  // autoplay, no preloading" contract: nothing plays until the tap that sets `videoActivated`.
  const player = useVideoPlayer(videoActivated && video ? video : null, (p) => {
    p.loop = false;
    if (videoActivated) p.play();
  });

  // Live playback state for the inline overlay control. The inline VideoView runs
  // WITHOUT native controls: the surrounding carousel + gesture tree swallows the
  // tap that re-summons the native control bar (so it shows once, auto-hides, then
  // can't be recalled). Instead a small overlay button rendered outside the gesture
  // tree drives play/pause, and it reflects this state.
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  // `loading` while the video is fetching/buffering — drives the spinner shown on
  // the overlay control after the user hits play (first load or a mid-play stall).
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const videoLoading = status === 'loading';
  // The file could not be fetched or decoded (a 404, a codec the device lacks, a dropped connection): say so, and let the person retry.
  const videoFailed = videoActivated && status === 'error';

  const retryVideo = () => {
    if (!video) return;
    player.replace(video);
    player.play();
  };

  const toggleInlinePlay = () => {
    if (player.playing) {
      player.pause();
    } else if (player.duration > 0 && player.currentTime >= player.duration - 0.25) {
      // Ended — restart from the top rather than no-op.
      player.replay();
    } else {
      player.play();
    }
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    if (next !== index) setIndex(next);
  };

  const goTo = (i: number) => {
    heroRef.current?.scrollTo({ x: i * width, animated: true });
    setIndex(i);
  };

  const openLightbox = (i: number) => {
    if (media[i]?.kind === 'video') setVideoActivated(true);
    setIndex(i);
    setLightboxOpen(true);
  };

  const playInline = () => setVideoActivated(true);

  const multiple = media.length > 1;

  // On the currently-visible slide: tap opens the full-screen lightbox (photos) or starts
  // inline playback (idle video); pulling the hero DOWN opens the lightbox too — the
  // Telegram-style "pull the header down to expand the photo" gesture. Both gestures are
  // declared *simultaneous* with the carousel's scroll gesture — otherwise the scroll view
  // blocks them and nothing fires (the bug behind "tap/drag does nothing").
  const currentIdleVideo = media[index]?.kind === 'video' && !videoActivated;
  // A video that's been started inline: its native play/pause controls own all
  // taps, so the hero tap gesture must stand down (otherwise it swallows the tap
  // and opens the lightbox instead of pausing).
  const currentActiveVideo = media[index]?.kind === 'video' && videoActivated;
  // RNGH types `simultaneousWithExternalGesture` around component refs; our ScrollView ref
  // resolves to the correct native handler at runtime, so this structural cast is safe.
  const scrollGestureRef = heroRef as unknown as RefObject<ComponentType | null>;
  const heroTap = Gesture.Tap()
    .maxDuration(300)
    // Disabled over a playing inline video so taps reach its native controls.
    .enabled(!currentActiveVideo)
    // RNGH stores the ref and reads it during gesture handling, never during render.
    // eslint-disable-next-line react-hooks/refs
    .simultaneousWithExternalGesture(scrollGestureRef)
    .onEnd((_e, success) => {
      if (!success) return;
      if (currentIdleVideo) runOnJS(playInline)();
      else runOnJS(openLightbox)(index);
    });
  // Pull down to expand. The hero sits at the top of the page, so a downward drag can't
  // scroll the page any further up — the gesture is "free" to claim (unlike a swipe up,
  // which fights normal scrolling). Horizontal drags fail fast so left/right paging stays.
  const heroPullDown = Gesture.Pan()
    .activeOffsetY([14, 1000])
    .failOffsetX([-16, 16])
    // eslint-disable-next-line react-hooks/refs
    .simultaneousWithExternalGesture(scrollGestureRef)
    .onEnd((e) => {
      if (e.translationY > 40) runOnJS(openLightbox)(index);
    });
  const heroGesture = Gesture.Race(heroPullDown, heroTap);

  return (
    <View style={{ height }}>
      <GestureDetector gesture={heroGesture}>
        <GHScrollView
          ref={heroRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScroll={onScroll}
          scrollEventThrottle={16}
        >
          {media.map((item, i) => (
            <View key={item.id} style={{ width, height }}>
              {item.kind === 'video' ? (
                // Only bind the shared player to the inline surface when the
                // lightbox is closed — two VideoViews on one player fight over
                // which surface plays, so hand the player to exactly one at a time.
                videoActivated && !lightboxOpen ? (
                  <VideoView
                    player={player}
                    nativeControls={false}
                    contentFit="cover"
                    style={{ width, height }}
                  />
                ) : (
                  <View className="flex-1 items-center justify-center bg-ink">
                    {posterUri ? (
                      <Image
                        source={{ uri: posterUri }}
                        style={{ position: 'absolute', width, height }}
                        contentFit="cover"
                        transition={200}
                        onError={() => {
                          // the uploaded poster is missing: the first photo takes over (a failing photo is left to itself)
                          if (posterUri === uploadedPoster) setPosterFailed(true);
                        }}
                        alt="Video preview"
                      />
                    ) : null}
                    <View className="h-16 w-16 items-center justify-center rounded-full bg-black/45">
                      <Play size={28} color={colors.white} strokeWidth={2.25} fill={colors.white} />
                    </View>
                    <Text className="mt-3 text-[13px] font-semibold uppercase tracking-wider text-white">
                      Video
                    </Text>
                  </View>
                )
              ) : (
                <Image
                  source={{ uri: item.uri }}
                  style={{ width, height }}
                  contentFit="cover"
                  transition={150}
                  cachePolicy="memory-disk"
                  // The slide in view (and the feed's already-cached cover) first; the rest queue behind it.
                  priority={Math.abs(i - index) === 0 ? 'high' : Math.abs(i - index) === 1 ? 'normal' : 'low'}
                  alt={`Listing photo ${i + 1} of ${media.length}`}
                />
              )}
            </View>
          ))}
        </GHScrollView>
      </GestureDetector>

      {/* Playback failed: say so and offer a retry. Outside the gesture tree like the other controls, so its tap is never swallowed. */}
      {currentActiveVideo && !lightboxOpen && videoFailed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Video could not be played. Tap to try again."
          onPress={retryVideo}
          className="absolute items-center justify-center gap-2 bg-black/70 px-6"
          style={{ top: 0, left: 0, width, height }}
        >
          <VideoIcon size={28} color={colors.white} strokeWidth={2} />
          <Text className="text-center text-[14px] font-semibold text-white">Couldn&apos;t play this video</Text>
          <Text className="text-center text-[12px] text-white/80">Tap to try again</Text>
        </Pressable>
      ) : null}

      {/* Always-visible full-screen affordance. Rendered outside the carousel and every
          GestureDetector, so this tap can never be intercepted by the scroll/gesture tree —
          the guaranteed way into the lightbox on top of tap-photo / swipe-up. */}
      <IconButton
        accessibilityLabel="View media full screen"
        onPress={() => openLightbox(index)}
        className="absolute bottom-[62px] left-4 bg-black/45"
        icon={<Maximize2 size={17} color={colors.white} strokeWidth={2.25} />}
      />

      {/* Reliable inline-play target. The hero's Tap gesture races the horizontal
          ScrollView and frequently loses — taps get swallowed and nothing plays.
          So playback is triggered by a plain Pressable rendered OUTSIDE the gesture
          tree (same trick as the fullscreen button above, which is why that one
          always works). Sized to the central play badge so horizontal swipes to the
          photos still pass through; only mounted while the video slide is idle. */}
      {currentIdleVideo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Play video"
          onPress={playInline}
          style={{
            position: 'absolute',
            top: height / 2 - 48,
            left: width / 2 - 48,
            width: 96,
            height: 96,
            borderRadius: 48,
          }}
        />
      ) : null}

      {/* Inline play/pause for the activated video. Rendered OUTSIDE the gesture
          tree (same trick as the fullscreen button) so its taps are never swallowed
          — the native control bar's are, which is why it's disabled inline. Kept
          small and centered so horizontal swipes to other slides pass around it. */}
      {currentActiveVideo && !lightboxOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? 'Pause video' : 'Play video'}
          onPress={toggleInlinePlay}
          disabled={videoLoading}
          className="absolute h-14 w-14 items-center justify-center rounded-full bg-black/45"
          style={{ top: height / 2 - 28, left: width / 2 - 28 }}
        >
          {videoLoading ? (
            <ActivityIndicator color={colors.white} />
          ) : isPlaying ? (
            <Pause size={26} color={colors.white} strokeWidth={2.25} fill={colors.white} />
          ) : (
            <Play size={26} color={colors.white} strokeWidth={2.25} fill={colors.white} />
          )}
        </Pressable>
      ) : null}

      {multiple ? (
        <>
          {/* Legibility scrim behind the thumbnail strip + counter. */}
          <LinearGradient
            pointerEvents="none"
            colors={['transparent', 'rgba(0,0,0,0.45)']}
            style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 96 }}
          />

          {/* Counter chip */}
          <View className="absolute bottom-[62px] right-4 rounded-full bg-black/50 px-2.5 py-1">
            <Text className="text-[12px] font-semibold text-white">
              {index + 1} / {media.length}
            </Text>
          </View>

          {/* Thumbnail strip */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="absolute inset-x-0 bottom-3"
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
          >
            {media.map((item, i) => {
              const activeThumb = i === index;
              return (
                <Pressable
                  key={`thumb-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={item.kind === 'video' ? 'View video' : `View photo ${i + 1}`}
                  onPress={() => goTo(i)}
                  hitSlop={6}
                  className={cn(
                    'overflow-hidden rounded-lg border-2',
                    activeThumb ? 'border-white' : 'border-white/30',
                  )}
                  style={{ opacity: activeThumb ? 1 : 0.6 }}
                >
                  {item.kind === 'video' ? (
                    <View style={{ width: THUMB_W, height: THUMB_H }} className="items-center justify-center bg-ink">
                      {posterUri && !posterFailed ? (
                        <Image
                          source={{ uri: posterUri }}
                          style={{ position: 'absolute', width: THUMB_W, height: THUMB_H }}
                          contentFit="cover"
                          transition={150}
                          onError={() => setPosterFailed(true)}
                          alt="Video preview"
                        />
                      ) : null}
                      <VideoIcon size={16} color={colors.white} strokeWidth={2} />
                    </View>
                  ) : (
                    <Image
                      source={{ uri: item.uri }}
                      style={{ width: THUMB_W, height: THUMB_H }}
                      contentFit="cover"
                      transition={150}
                      cachePolicy="memory-disk"
                      priority="low"
                    />
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      ) : null}

      <MediaLightbox
        visible={lightboxOpen}
        media={media}
        index={index}
        onIndexChange={setIndex}
        onClose={() => {
          // Stop playback when leaving full screen (X, hardware back, or
          // swipe-dismiss all route through here) — otherwise the shared player
          // keeps playing after the lightbox is gone.
          player.pause();
          setLightboxOpen(false);
        }}
        videoPlayer={video ? player : null}
      />
    </View>
  );
}
