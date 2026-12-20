import { File, UploadType } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as VideoThumbnails from 'expo-video-thumbnails';

import { apiClient } from '@/lib/api';
import { containerToContentType, validateVideoFile } from '@/lib/video-validation';
import { resolveMediaUrl } from '@/lib/media-url';
import { posterUrlFor } from '@/lib/video-poster';

export { posterUrlFor };

/**
 * Owner (direct-owner) listing video upload — the marketplace-app twin of
 * partner-app's broker service. Video goes direct-to-R2 (never through our
 * server) via a one-time presigned PUT; Postgres holds only the metadata row.
 * Authorization + the one-video-per-listing rule live in the
 * `listings.requestVideo` contract (`modules/listings/media.ts`); the SigV4 presign + post-upload size check
 * live in `apps/api/src/routes/v1/media.ts`'s `/media/video/*` routes (the REST
 * replacement for the shared `presign-video-upload` Edge Function).
 */

/** Opens the system picker restricted to videos. Returns null if cancelled or permission denied. */
export async function pickVideo(): Promise<ImagePicker.ImagePickerAsset | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['videos'],
    quality: 1,
  });
  if (result.canceled || !result.assets.length) return null;
  return result.assets[0];
}

export type VideoUploadErrorKind =
  | 'unsupported_format'
  | 'file_too_large'
  | 'video_already_exists'
  | 'network'
  | 'server';

export interface VideoUploadError {
  kind: VideoUploadErrorKind;
  message: string;
}

export interface ListingVideo {
  id: string;
  storage_url: string;
  status: 'pending' | 'ready' | 'failed';
  /** On a published listing the video waits for a moderator: seekers do not see it until it is approved. */
  awaiting_review?: boolean;
}

export interface VideoUploadHandle {
  mediaId: string;
}

/** Best-effort cleanup so a failed attempt doesn't permanently occupy the one-video slot. */
async function releaseFailedSlot(listingId: string, mediaId: string): Promise<void> {
  try {
    await apiClient.contract('listings.deleteMedia', { id: listingId, media_id: mediaId });
  } catch {
    // Ignored — worst case the owner sees "video already exists" and can delete
    // it manually from the listing form.
  }
}

/**
 * Reads the picked file, validates it (magic-byte sniff + size cap), requests a
 * placeholder row + presigned R2 URL, PUTs the bytes directly to R2, then
 * confirms the upload. Rejects with a specific error kind at every stage.
 */
export async function uploadListingVideo(
  listingId: string,
  fileUri: string,
  onProgress?: (fraction: number) => void,
): Promise<VideoUploadHandle | { error: VideoUploadError }> {
  const file = new File(fileUri);
  const sizeBytes = file.size;

  const handle = file.open();
  let head: Uint8Array;
  try {
    head = await handle.readBytes(12);
  } finally {
    handle.close();
  }

  const validation = validateVideoFile(head, sizeBytes ?? 0);
  if (!validation.ok) {
    return { error: { kind: validation.error, message: validationMessage(validation.error) } };
  }
  const contentType = containerToContentType(validation.container);

  const { data: reqData, error: reqError } = await apiClient.contract('listings.requestVideo', {
    id: listingId,
    content_type: contentType,
    size_bytes: sizeBytes ?? 0,
  });
  if (reqError || !reqData) {
    const kind: VideoUploadErrorKind =
      reqError?.message === 'video_already_exists' ? 'video_already_exists' : 'server';
    return { error: { kind, message: requestErrorMessage(kind) } };
  }
  const { media_id: mediaId } = reqData;

  let uploadUrl: string;
  {
    const { data, error } = await apiClient.request<{ upload_url: string; content_type: string }>(
      'POST',
      '/media/video/presign',
      { media_id: mediaId },
    );
    if (error) {
      await releaseFailedSlot(listingId, mediaId);
      return { error: invokeError(error.message) };
    }
    if (!data?.upload_url) {
      await releaseFailedSlot(listingId, mediaId);
      return { error: { kind: 'server', message: "Couldn't start the upload. Try again." } };
    }
    uploadUrl = data.upload_url;
  }

  try {
    const task = file.createUploadTask(uploadUrl, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'Content-Type': contentType },
      onProgress: ({ bytesSent, totalBytes }) => {
        if (totalBytes > 0) onProgress?.(bytesSent / totalBytes);
      },
    });
    const result = await task.uploadAsync();
    if (!result || result.status < 200 || result.status >= 300) {
      throw new Error(`Upload responded with status ${result?.status}`);
    }
  } catch {
    await releaseFailedSlot(listingId, mediaId);
    return { error: { kind: 'network', message: 'Upload failed. Check your connection and try again.' } };
  }

  {
    const { data, error } = await apiClient.request<{ status: string }>('POST', '/media/video/confirm', {
      media_id: mediaId,
    });
    if (error) {
      await releaseFailedSlot(listingId, mediaId);
      // A non-2xx confirm carries its code in `error.message` (e.g. the 422
      // size-cap rejection's `file_too_large`) — the api-client normalizes both
      // transport failures and server error bodies into this same field.
      if (error.message === 'file_too_large') {
        return { error: { kind: 'file_too_large', message: validationMessage('file_too_large') } };
      }
      // the server reads the stored file's first bytes: a file that is not really an MP4 or WebM is refused and deleted
      if (error.message === 'unsupported_format') {
        return { error: { kind: 'unsupported_format', message: validationMessage('unsupported_format') } };
      }
      return { error: invokeError(error.message) };
    }
    if (data?.status !== 'ready') {
      await releaseFailedSlot(listingId, mediaId);
      return { error: { kind: 'server', message: "Couldn't confirm the upload. Try again." } };
    }
  }

  // Best-effort poster so the gallery shows a frame instead of a black screen.
  // Never fails the upload — a missing poster just falls back to the idle frame.
  await uploadVideoPoster(mediaId, fileUri);

  return { mediaId };
}

/**
 * Generates a poster on-device from the picked video (the uploader already has
 * the file locally, so this costs no download) and PUTs it straight to R2 via a
 * presigned URL — the *same* direct-to-R2 path the video itself uses. Entirely
 * best-effort — a missing poster just falls back to the idle frame.
 */
async function uploadVideoPoster(mediaId: string, fileUri: string): Promise<void> {
  // The video (and thus its poster) is served only from the CDN/R2; without a
  // CDN base configured there's nowhere to resolve it, so skip.
  if (!process.env.EXPO_PUBLIC_MEDIA_CDN_BASE) return;
  try {
    const { uri } = await VideoThumbnails.getThumbnailAsync(fileUri, { time: 1000, quality: 0.7 });

    const { data, error } = await apiClient.request<{ upload_url: string; poster_key: string }>(
      'POST',
      '/media/video/poster/presign',
      { media_id: mediaId },
    );
    if (error || !data?.upload_url) return;

    // Same binary upload mechanism as the video PUT — proven against R2. The
    // Content-Type must match what the URL was signed with (image/jpeg).
    const task = new File(uri).createUploadTask(data.upload_url, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'Content-Type': 'image/jpeg' },
    });
    await task.uploadAsync();
  } catch {
    // Poster is optional; ignore any failure.
  }
}

/** The caller's current (non-failed) video for a listing, or null: the live one, else the one waiting for review. */
export async function getListingVideo(listingId: string): Promise<ListingVideo | null> {
  const { data, error } = await apiClient.contract('listings.listMedia', { id: listingId });
  if (error || !data) return null;
  const videos = data.filter((m) => m.media_type === 'video' && m.status !== 'failed');
  const video = videos.find((m) => !m.awaiting_review) ?? videos[0];
  return video
    ? { id: video.id, storage_url: video.storage_url, status: video.status, awaiting_review: video.awaiting_review }
    : null;
}

export async function deleteListingVideo(listingId: string, mediaId: string): Promise<void> {
  const { error } = await apiClient.contract('listings.deleteMedia', { id: listingId, media_id: mediaId });
  if (error) throw new Error(error.message);
}

/**
 * Resolves a video's stored R2 object key to a playable URL. Reuses the same
 * resolver (and EXPO_PUBLIC_MEDIA_CDN_BASE hook) as image resolution, exactly
 * like the tenant-facing gallery does for `Property.video`.
 */
export function videoUrl(key: string | null | undefined): string | null {
  return resolveMediaUrl(key);
}

/**
 * Maps a failed presign/confirm call into a user-facing error. `network_error`
 * is the api-client's own code for a transport-level failure (never reached the
 * server) — distinct from the server responding with an error status, which is
 * everything else here.
 */
function invokeError(code: string): VideoUploadError {
  if (code === 'network_error') {
    return {
      kind: 'network',
      message: "Couldn't reach the upload service. Check your connection and try again.",
    };
  }
  return { kind: 'server', message: "Couldn't start the upload. Please try again shortly." };
}

function validationMessage(kind: 'unsupported_format' | 'file_too_large'): string {
  return kind === 'file_too_large'
    ? 'Video is over the 50MB limit.'
    : 'Unsupported format — use MP4 or WebM.';
}

function requestErrorMessage(kind: VideoUploadErrorKind): string {
  return kind === 'video_already_exists'
    ? 'This listing already has a video, or a new one is waiting for review. Delete it before adding another.'
    : "Couldn't start the upload. Try again.";
}
