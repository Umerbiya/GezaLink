import { Image } from 'expo-image';
import { useState } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';

import { cn } from '@/lib/cn';

export interface ListingGalleryProps {
  images: string[];
  height?: number;
}

/** Full-bleed, swipeable image pager with page dots for the listing detail header. */
export function ListingGallery({ images, height = 320 }: ListingGalleryProps) {
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(0);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    if (next !== index) setIndex(next);
  };

  return (
    <View style={{ height }}>
      <ScrollView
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

      {images.length > 1 ? (
        <View className="absolute bottom-4 w-full flex-row justify-center gap-1.5">
          {images.map((uri, i) => (
            <View
              key={`dot-${uri}-${i}`}
              className={cn('h-1.5 rounded-full', i === index ? 'w-5 bg-white' : 'w-1.5 bg-white/60')}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
