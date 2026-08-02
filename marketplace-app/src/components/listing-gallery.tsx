import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Maximize2, Play, Video as VideoIcon } from 'lucide-react-native';
import { type ComponentType, type RefObject, useMemo, useRef, useState } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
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
  const heroRef = useRef<ScrollView>(null);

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
  // RNGH types `simultaneousWithExternalGesture` around component refs; our ScrollView ref
  // resolves to the correct native handler at runtime, so this structural cast is safe.
  const scrollGestureRef = heroRef as unknown as RefObject<ComponentType | null>;
  const heroTap = Gesture.Tap()
    .maxDuration(300)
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
                videoActivated ? (
                  <VideoView
                    player={player}
                    nativeControls
                    contentFit="cover"
                    style={{ width, height }}
                  />
                ) : (
                  <View className="flex-1 items-center justify-center bg-ink">
                    <View className="h-16 w-16 items-center justify-center rounded-full bg-white/20">
                      <Play size={28} color={colors.white} strokeWidth={2.25} fill={colors.white} />
                    </View>
                    <Text className="mt-3 text-[13px] font-semibold uppercase tracking-wider text-white/80">
                      Video
                    </Text>
                  </View>
                )
              ) : (
                <Image
                  source={{ uri: item.uri }}
                  style={{ width, height }}
                  contentFit="cover"
                  transition={200}
                  alt={`Listing photo ${i + 1} of ${media.length}`}
                />
              )}
            </View>
          ))}
        </GHScrollView>
      </GestureDetector>

      {/* Always-visible full-screen affordance. Rendered outside the carousel and every
          GestureDetector, so this tap can never be intercepted by the scroll/gesture tree —
          the guaranteed way into the lightbox on top of tap-photo / swipe-up. */}
      <IconButton
        accessibilityLabel="View media full screen"
        onPress={() => openLightbox(index)}
        className="absolute bottom-[62px] left-4 bg-black/45"
        icon={<Maximize2 size={17} color={colors.white} strokeWidth={2.25} />}
      />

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
                      <VideoIcon size={16} color={colors.white} strokeWidth={2} />
                    </View>
                  ) : (
                    <Image
                      source={{ uri: item.uri }}
                      style={{ width: THUMB_W, height: THUMB_H }}
                      contentFit="cover"
                      transition={150}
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
        onClose={() => setLightboxOpen(false)}
        videoPlayer={video ? player : null}
      />
    </View>
  );
}
