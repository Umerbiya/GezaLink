import { Image } from 'expo-image';
import { useState } from 'react';
import {
  FlatList,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  View,
} from 'react-native';

import { cn } from '@/lib/cn';

export interface ImageCarouselProps {
  /** Ordered image URLs. A single-image list simply hides the pager dots. */
  images: string[];
  /** Fixed pixel height of the media strip. */
  height?: number;
  /** Accessibility label prefix; the slide index is appended per image. */
  alt?: string;
  className?: string;
}

/**
 * Horizontally-paged image gallery built on a native `FlatList` (Expo Go safe) and
 * `expo-image` slides. Width is measured via `onLayout` so each page snaps exactly to
 * the container — this lets the carousel live inside cards of any width without a prop.
 */
export function ImageCarousel({ images, height = 200, alt, className }: ImageCarouselProps) {
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(0);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && w !== width) setWidth(w);
  };

  const onMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return;
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    if (next !== active) setActive(next);
  };

  return (
    <View className={cn('relative overflow-hidden bg-card-border', className)} style={{ height }} onLayout={onLayout}>
      {width > 0 ? (
        <FlatList
          data={images}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          keyExtractor={(uri, i) => `${i}-${uri}`}
          // A feed card holds up to 20 photos but shows one: render the first slide, then
          // only its neighbours as the person swipes, so a card never starts 10 downloads.
          initialNumToRender={1}
          maxToRenderPerBatch={1}
          windowSize={3}
          removeClippedSubviews
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onMomentumScrollEnd={onMomentumEnd}
          renderItem={({ item, index }) => (
            <Image
              source={{ uri: item }}
              style={{ width, height }}
              contentFit="cover"
              transition={150}
              cachePolicy="memory-disk"
              recyclingKey={item}
              priority={index === 0 ? 'high' : 'normal'}
              alt={alt ? `${alt} — photo ${index + 1}` : undefined}
            />
          )}
        />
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
    </View>
  );
}
