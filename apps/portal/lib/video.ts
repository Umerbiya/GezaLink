/**
 * Pure rules for showing a listing's video on the web (video audit, dec-20). Kept out of `listing-gallery.tsx` so a test can
 * pin them without a DOM.
 */

/**
 * Map a video URL's extension to a MIME type so the `<source>` carries an explicit `type`. R2/CDN objects occasionally serve a
 * generic content-type, and a typeless `<source>` makes some browsers refuse to play: declaring the type up front lets them
 * attempt playback regardless. `undefined` for an unknown extension, so the attribute is simply omitted.
 */
export function videoMimeType(url: string): string | undefined {
  const path = (url.split(/[?#]/)[0] ?? '').toLowerCase();
  if (path.endsWith('.webm')) return 'video/webm';
  if (path.endsWith('.ogv') || path.endsWith('.ogg')) return 'video/ogg';
  if (path.endsWith('.mov')) return 'video/quicktime';
  if (path.endsWith('.m4v') || path.endsWith('.mp4')) return 'video/mp4';
  return undefined;
}

/**
 * Append a media-fragment timestamp (`#t=0.1`) so the browser seeks a fraction of a second in and paints that frame as a still: a
 * real cover derived from the video itself, for a video with no poster. Without this (and without a `poster`) browsers show a
 * black void until playback. Left untouched if the URL already carries a fragment.
 */
export function videoFrameSrc(url: string): string {
  return url.includes('#') ? url : `${url}#t=0.1`;
}

/**
 * The still shown for a video: the poster the app uploaded beside it, else the listing's first photo, else nothing (the caller then
 * paints a frame of the video). The app's poster upload is best effort, so the object may not exist: `uploadedFailed` is true once
 * the browser found out it did not.
 */
export function chooseVideoPoster(uploaded: string | null | undefined, uploadedFailed: boolean, firstPhoto: string | null | undefined): string | null {
  if (uploaded && !uploadedFailed) return uploaded;
  return firstPhoto ?? null;
}
