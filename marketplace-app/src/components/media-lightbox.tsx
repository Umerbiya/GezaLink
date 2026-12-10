import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { X } from 'lucide-react-native';
import type { VideoPlayer } from 'expo-video';
import { VideoView } from 'expo-video';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Modal,
  type ScrollViewInstance,
  StatusBar,
  Text,
  View,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  ScrollView as GHScrollView,
} from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButton } from '@/components/ui/icon-button';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { MediaItem } from '@/types/media';

export interface MediaLightboxProps {
  visible: boolean;
  media: MediaItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /** Player backing the listing's video item — shared with the inline hero so playback carries over. */
  videoPlayer?: VideoPlayer | null;
}

const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 700;

interface ZoomableImageProps {
  uri: string;
  width: number;
  height: number;
  onZoomChange: (zoomed: boolean) => void;
}

/** Pinch-to-zoom + pan-when-zoomed + double-tap-to-zoom, reset externally via `resetKey`. */
function ZoomableImage({ uri, width, height, onZoomChange }: ZoomableImageProps) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    onZoomChange(zoomed);
  }, [zoomed, onZoomChange]);

  const reset = () => {
    'worklet';
    scale.set(withTiming(1));
    translateX.set(withTiming(0));
    translateY.set(withTiming(0));
    savedScale.set(1);
    savedTranslateX.set(0);
    savedTranslateY.set(0);
    runOnJS(setZoomed)(false);
  };

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onUpdate((e) => {
          scale.set(Math.min(Math.max(savedScale.get() * e.scale, 1), MAX_SCALE));
        })
        .onEnd(() => {
          savedScale.set(scale.get());
          if (scale.get() <= 1.02) {
            reset();
          } else {
            runOnJS(setZoomed)(true);
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(zoomed)
        .maxPointers(2)
        .onUpdate((e) => {
          translateX.set(savedTranslateX.get() + e.translationX);
          translateY.set(savedTranslateY.get() + e.translationY);
        })
        .onEnd(() => {
          savedTranslateX.set(translateX.get());
          savedTranslateY.set(translateY.get());
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [zoomed],
  );

  const doubleTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd(() => {
          if (scale.get() > 1) {
            reset();
          } else {
            scale.set(withTiming(DOUBLE_TAP_SCALE));
            savedScale.set(DOUBLE_TAP_SCALE);
            runOnJS(setZoomed)(true);
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const composed = Gesture.Simultaneous(pinch, pan, doubleTap);

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.get() },
      { translateY: translateY.get() },
      { scale: scale.get() },
    ],
  }));

  return (
    <GestureDetector gesture={composed}>
      <Animated.View style={[{ width, height }, style]}>
        <Image source={{ uri }} style={{ width, height }} contentFit="contain" transition={150} />
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * Full-screen photo/video lightbox for the listing gallery. Images support pinch-to-zoom,
 * pan-when-zoomed and double-tap-to-zoom; every page (zoomed or not) can be dismissed with a
 * downward swipe. The video page reuses the `videoPlayer` instance passed in from the hero
 * carousel so play position/state survives the hand-off between inline and full-screen.
 */
export function MediaLightbox({
  visible,
  media,
  index,
  onIndexChange,
  onClose,
  videoPlayer,
}: MediaLightboxProps) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [zoomed, setZoomed] = useState(false);
  const [layout, setLayout] = useState({ width: 0, height: 0 });

  const translateY = useSharedValue(0);
  const backdropOpacity = useSharedValue(1);

  useEffect(() => {
    if (visible) {
      translateY.set(0);
      backdropOpacity.set(1);
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ x: index * layout.width, animated: false });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const close = () => onClose();

  const dismissPan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!zoomed)
        .activeOffsetY([15, 1000])
        .failOffsetX([-20, 20])
        .onUpdate((e) => {
          if (e.translationY < 0) return;
          translateY.set(e.translationY);
          backdropOpacity.set(Math.max(1 - e.translationY / (DISMISS_DISTANCE * 3), 0.3));
        })
        .onEnd((e) => {
          if (e.translationY > DISMISS_DISTANCE || e.velocityY > DISMISS_VELOCITY) {
            translateY.set(withTiming(layout.height));
            backdropOpacity.set(withTiming(0));
            runOnJS(close)();
          } else {
            translateY.set(withSpring(0));
            backdropOpacity.set(withTiming(1));
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [zoomed, layout.height],
  );

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.get() }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.get(),
  }));

  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (layout.width <= 0) return;
    const next = Math.round(e.nativeEvent.contentOffset.x / layout.width);
    if (next !== index) onIndexChange(next);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <StatusBar hidden />
      <View
        className="flex-1"
        onLayout={(e) => setLayout({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      >
        <Animated.View className="absolute inset-0" style={backdropStyle}>
          <BlurView intensity={60} tint="dark" style={{ flex: 1 }}>
            <View className="flex-1 bg-black/60" />
          </BlurView>
        </Animated.View>

        <GestureDetector gesture={dismissPan}>
          <Animated.View style={[{ flex: 1 }, sheetStyle]}>
            {/* Remounted on every open (via the `visible` gate) so each ZoomableImage's local
                zoom state starts fresh without an imperative reset-in-effect. */}
            {visible && layout.width > 0 ? (
              <GHScrollView
                ref={scrollRef}
                horizontal
                pagingEnabled
                scrollEnabled={!zoomed}
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={onScrollEnd}
              >
                {media.map((item, i) => (
                  <View
                    key={item.id}
                    style={{ width: layout.width, height: layout.height }}
                    className="items-center justify-center"
                  >
                    {item.kind === 'video' ? (
                      videoPlayer ? (
                        <VideoView
                          player={videoPlayer}
                          nativeControls
                          contentFit="contain"
                          style={{ width: layout.width, height: layout.height }}
                        />
                      ) : null
                    ) : (
                      <ZoomableImage
                        uri={item.uri}
                        width={layout.width}
                        height={layout.height}
                        onZoomChange={i === index ? setZoomed : () => {}}
                      />
                    )}
                  </View>
                ))}
              </GHScrollView>
            ) : null}
          </Animated.View>
        </GestureDetector>

        <View
          style={{ paddingTop: insets.top + 8 }}
          className="absolute left-0 right-0 top-0 flex-row items-center justify-between px-4"
        >
          <IconButton
            accessibilityLabel="Close"
            onPress={close}
            className="bg-black/40"
            icon={<X size={22} color={colors.white} strokeWidth={2.25} />}
          />
          {media.length > 1 ? (
            <View className="rounded-full bg-black/40 px-3 py-1.5">
              <Text className="text-[12px] font-semibold text-white">
                {index + 1} / {media.length}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
