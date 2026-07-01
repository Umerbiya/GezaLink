'use client';

import { useState } from 'react';
import { MediaUploader, type MediaItem } from './MediaUploader';

interface MediaManagerProps {
  listingId: string;
  initialMedia: MediaItem[];
}

export function MediaManager({ listingId, initialMedia }: MediaManagerProps) {
  const [media, setMedia] = useState<MediaItem[]>(initialMedia);

  return <MediaUploader listingId={listingId} media={media} onMediaChange={setMedia} />;
}
