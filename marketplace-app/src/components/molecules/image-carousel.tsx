import { Image } from 'expo-image';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Animated, Easing, type LayoutChangeEvent, PanResponder, View } from 'react-native';

import { cn } from '@/lib/cn';
import { dragOffset, isSlideLive, pageOffset, settleIndex, shouldClaimPan } from '@/lib/carousel-pan';
import { isTap } from '@/lib/tap-slop';

export interface ImageCarouselProps {
  /** Ordered image URLs. A single-image list simply hides the pager dots. */
  images: string[];
  /** Fixed pixel height of the media strip. */
  height?: number;
  /** Accessibility label prefix; the slide index is appended per image. */
  alt?: string;
  className?: string;
  /** A tap on the photo (not a swipe). */
  onPress?: () => void;
  /** Overlays drawn over the photo (badges, the save heart). They are inside the pager so a touch on them is still the photo's. */
  children?: ReactNode;
}

const SETTLE_MS = 220;

/**
 * Horizontally-paged image gallery for the feed card: a strip of slides moved by `Animated` and driven by
 * the JS touch responder (`PanResponder`), which also decides tap versus swipe. It is not a native scroll
 * view, and it must not sit inside a `Pressable`:
 * - a native horizontal scroll view inside the card never claimed a drag lasting about 400 ms or more on
 *   the test phone (the photo did not move and the release opened the listing);
 * - React Native's responder system lets a view take a touch from an ANCESTOR that already holds it only
 *   from above, never from a descendant, so a pager inside the card's `Pressable` can never claim a drag.
 * So the pager takes the touch itself on press, pages on a sideways drag, calls `onPress` on a tap, and lets
 * the feed's native vertical scroll cancel it. Width is measured via `onLayout`; only the shown photo and
 * its neighbours hold an image, so a card never starts 20 downloads. The rules are in `lib/carousel-pan.ts`.
 */
export function ImageCarousel({ images, height = 200, alt, className, onPress, children }: ImageCarouselProps) {
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(0);

  const [translateX] = useState(() => new Animated.Value(0));
  // The responder is built once, so it reads the live values from refs kept in sync by the effects below.
  const widthRef = useRef(0);
  const activeRef = useRef(0);
  const countRef = useRef(images.length);
  useEffect(() => {
    countRef.current = images.length;
  }, [images.length]);

  const goTo = (index: number) => {
    activeRef.current = index;
    setActive(index);
    Animated.timing(translateX, {
      toValue: pageOffset(index, widthRef.current),
      duration: SETTLE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  };
  const goToRef = useRef(goTo);
  useEffect(() => {
    goToRef.current = goTo;
  });
  const onPressRef = useRef(onPress);
  useEffect(() => {
    onPressRef.current = onPress;
  }, [onPress]);
  // True once the drag has been taken as a swipe (it can no longer be a tap).
  const swipingRef = useRef(false);

  // Built exactly once and only ever run later, inside real gesture callbacks, so eslint's static
  // ref-in-render check cannot see that (the same pattern as `ui/range-slider.tsx`).
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() =>
    PanResponder.create({
      // Take the touch on press: a tap and a swipe are both decided here (see the doc comment).
      onStartShouldSetPanResponder: () => true,
      // Until the drag is a swipe the feed's own gesture may still take it back; after that nothing may.
      onPanResponderTerminationRequest: () => !swipingRef.current,
      onPanResponderGrant: () => {
        swipingRef.current = false;
        translateX.stopAnimation();
      },
      onPanResponderMove: (_, g) => {
        if (!swipingRef.current) {
          if (countRef.current <= 1 || widthRef.current <= 0 || !shouldClaimPan(g.dx, g.dy)) return;
          swipingRef.current = true;
        }
        translateX.setValue(
          dragOffset({ active: activeRef.current, count: countRef.current, width: widthRef.current, dx: g.dx }),
        );
      },
      onPanResponderRelease: (_, g) => {
        if (swipingRef.current) {
          swipingRef.current = false;
          goToRef.current(
            settleIndex({
              active: activeRef.current,
              count: countRef.current,
              width: widthRef.current,
              dx: g.dx,
              vx: g.vx,
            }),
          );
        } else if (isTap({ x: 0, y: 0 }, { x: g.dx, y: g.dy })) {
          onPressRef.current?.();
        }
      },
      onPanResponderTerminate: () => {
        if (swipingRef.current) {
          swipingRef.current = false;
          goToRef.current(activeRef.current);
        }
      },
    }),
  );

  // A feed cell is recycled for another listing: start that one on its first photo.
  const firstImage = images[0];
  useEffect(() => {
    activeRef.current = 0;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActive(0);
    translateX.stopAnimation();
    translateX.setValue(0);
  }, [firstImage, translateX]);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && w !== widthRef.current) {
      widthRef.current = w;
      setWidth(w);
      translateX.setValue(pageOffset(activeRef.current, w));
    }
  };

  return (
    <View
      className={cn('relative overflow-hidden bg-card-border', className)}
      style={{ height }}
      onLayout={onLayout}
      {...pan.panHandlers}
    >
      {width > 0 ? (
        <Animated.View style={{ flexDirection: 'row', width: width * images.length, height, transform: [{ translateX }] }}>
          {images.map((uri, i) => (
            <View key={`${i}-${uri}`} style={{ width, height }}>
              {isSlideLive(i, active) ? (
                <Image
                  source={{ uri }}
                  style={{ width, height }}
                  contentFit="cover"
                  transition={150}
                  cachePolicy="memory-disk"
                  recyclingKey={uri}
                  priority={i === 0 ? 'high' : 'normal'}
                  alt={alt ? `${alt} — photo ${i + 1}` : undefined}
                />
              ) : null}
            </View>
          ))}
        </Animated.View>
      ) : null}

      {/* Pager dots — active page widens into a pill. */}
      {images.length > 1 ? (
        <View className="absolute inset-x-0 bottom-2 flex-row items-center justify-center gap-1.5">
          {images.map((uri, i) => (
            <View
              key={`${i}-${uri}`}
              className={cn('h-1.5 rounded-full', i === active ? 'w-4 bg-white' : 'w-1.5 bg-white/60')}
            />
          ))}
        </View>
      ) : null}

      {children}
    </View>
  );
}
