/** A single item in a listing's media carousel / lightbox — either a photo or its one video. */
export type MediaItem =
  | { id: string; kind: 'image'; uri: string }
  | { id: string; kind: 'video'; uri: string };
