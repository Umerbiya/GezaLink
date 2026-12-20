/**
 * The poster of a listing video, by the key convention the server and the upload share (video audit, dec-20):
 * `videos/<listing>/<base>.mp4` is shown with `listings/<listing>/<base>.jpg`. The server's twin is `posterKeyForVideo`
 * (`packages/api/src/storage/keys.ts`), which acts on a bare key; this acts on the resolved URL. `core-sdk/src/__fixtures__/
 * video-poster.json` holds the two equal. The poster upload is best effort, so the file may not exist: the gallery falls back.
 */
export function posterUrlFor(videoUrl: string | null | undefined): string | null {
  if (!videoUrl) return null;
  return videoUrl.replace(/\/videos\//, '/listings/').replace(/\.(mp4|webm|mov)(\?.*)?$/i, '.jpg');
}
