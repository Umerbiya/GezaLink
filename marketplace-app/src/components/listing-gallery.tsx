import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { cn } from '@/lib/cn';

export interface ListingGalleryProps {
  images: string[];
  height?: number;
}

const THUMB_W = 52;
const THUMB_H = 40;

/**
 * Product image gallery for the listing detail header: a full-bleed, swipeable
 * carousel (the hero image) synced with a tappable thumbnail strip. The active
 * thumbnail is highlighted, and a counter chip shows the current position.
 */
export function ListingGallery({ images, height = 320 }: ListingGalleryProps) {
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const heroRef = useRef<ScrollView>(null);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    if (next !== index) setIndex(next);
  };

  const goToImage = (i: number) => {
    heroRef.current?.scrollTo({ x: i * width, animated: true });
    setIndex(i);
  };

  const multiple = images.length > 1;

  return (
    <View style={{ height }}>
      {/* Hero image — swipeable carousel */}
      <ScrollView
        ref={heroRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        {images.map((uri, i) => (
          <Image
            key={`${uri}-${i}`}
            source={{ uri }}
            style={{ width, height }}
            contentFit="cover"
            transition={200}
            alt={`Listing photo ${i + 1} of ${images.length}`}
          />
        ))}
      </ScrollView>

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
              {index + 1} / {images.length}
            </Text>
          </View>

          {/* Thumbnail strip */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="absolute inset-x-0 bottom-3"
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
          >
            {images.map((uri, i) => {
              const activeThumb = i === index;
              return (
                <Pressable
                  key={`thumb-${uri}-${i}`}
                  accessibilityRole="button"
                  accessibilityLabel={`View photo ${i + 1}`}
                  onPress={() => goToImage(i)}
                  hitSlop={6}
                  className={cn(
                    'overflow-hidden rounded-lg border-2',
                    activeThumb ? 'border-white' : 'border-white/30',
                  )}
                  style={{ opacity: activeThumb ? 1 : 0.6 }}
                >
                  <Image
                    source={{ uri }}
                    style={{ width: THUMB_W, height: THUMB_H }}
                    contentFit="cover"
                    transition={150}
                  />
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      ) : null}
    </View>
  );
}
