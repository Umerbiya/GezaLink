import { File, UploadType } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';
import { containerToContentType, validateVideoFile } from '@/lib/video-validation';
import { resolveMediaUrl } from '@/services/supabase/listings-repo';

/**
 * Owner (direct-owner) listing video upload — the marketplace-app twin of
 * partner-app's broker service. Video goes direct-to-R2 (never through our
 * server) via a one-time presigned PUT; Supabase Postgres holds only the
 * metadata row. Authorization + the one-video-per-listing rule live in the
 * owner_request_video_upload RPC; the SigV4 presign + post-upload size check
 * live in the SHARED presign-video-upload Edge Function.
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
}

export interface VideoUploadHandle {
  mediaId: string;
}

/** Best-effort cleanup so a failed attempt doesn't permanently occupy the one-video slot. */
async function releaseFailedSlot(mediaId: string): Promise<void> {
  try {
    await supabase.rpc('owner_delete_listing_video', { p_media_id: mediaId });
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
    head = handle.readBytes(12);
  } finally {
    handle.close();
  }

  const validation = validateVideoFile(head, sizeBytes ?? 0);
  if (!validation.ok) {
    return { error: { kind: validation.error, message: validationMessage(validation.error) } };
  }
  const contentType = containerToContentType(validation.container);

  const { data: reqData, error: reqError } = await supabase.rpc('owner_request_video_upload', {
    p_listing_id: listingId,
    p_content_type: contentType,
    p_size_bytes: sizeBytes,
  });
  if (reqError || !reqData) {
    const kind: VideoUploadErrorKind =
      reqError?.message === 'video_already_exists' ? 'video_already_exists' : 'server';
    return { error: { kind, message: requestErrorMessage(kind) } };
  }
  const { media_id: mediaId, object_key: objectKey } = reqData as {
    media_id: string;
    object_key: string;
  };

  let uploadUrl: string;
  {
    const { data, error } = await supabase.functions.invoke('presign-video-upload', {
      body: { action: 'presign', media_id: mediaId },
    });
    if (error) {
      await releaseFailedSlot(mediaId);
      return { error: await invokeError(error) };
    }
    if (!data?.upload_url) {
      await releaseFailedSlot(mediaId);
      return { error: { kind: 'server', message: "Couldn't start the upload. Try again." } };
    }
    uploadUrl = data.upload_url as string;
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
    await releaseFailedSlot(mediaId);
    return { error: { kind: 'network', message: 'Upload failed. Check your connection and try again.' } };
  }

  {
    const { data, error } = await supabase.functions.invoke('presign-video-upload', {
      body: { action: 'confirm', media_id: mediaId },
    });
    if (error) {
      await releaseFailedSlot(mediaId);
      // A non-2xx confirm carries its code in the error body (e.g. the 422
      // size-cap rejection), not in `data` — which is null on any error.
      if (error instanceof FunctionsHttpError && (await functionErrorCode(error)) === 'file_too_large') {
        return { error: { kind: 'file_too_large', message: validationMessage('file_too_large') } };
      }
      const kind: VideoUploadErrorKind = error instanceof FunctionsFetchError ? 'network' : 'server';
      return {
        error: {
          kind,
          message:
            kind === 'network'
              ? "Couldn't reach the upload service. Check your connection and try again."
              : "Couldn't confirm the upload. Try again.",
        },
      };
    }
    if (data?.status !== 'ready') {
      await releaseFailedSlot(mediaId);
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
 * presigned URL — the *same* direct-to-R2 path the video itself uses. This is
 * deliberately NOT the Supabase-upload + `mirror-listing-media` route the photo
 * path uses: a poster has no `listing_media` row, so the mirror-to-r2 cron can
 * never heal it, and a single failed mirror would strand the poster off-CDN
 * forever. Presigning to R2 removes that whole failure class. Entirely
 * best-effort — a missing poster just falls back to the idle frame.
 */
async function uploadVideoPoster(mediaId: string, fileUri: string): Promise<void> {
  // The video (and thus its poster) is served only from the CDN/R2; without a
  // CDN base configured there's nowhere to resolve it, so skip.
  if (!process.env.EXPO_PUBLIC_MEDIA_CDN_BASE) return;
  try {
    const { uri } = await VideoThumbnails.getThumbnailAsync(fileUri, { time: 1000, quality: 0.7 });

    const { data, error } = await supabase.functions.invoke('presign-video-upload', {
      body: { action: 'presign_poster', media_id: mediaId },
    });
    const uploadUrl = (data as { upload_url?: string } | null)?.upload_url;
    if (error || !uploadUrl) return;

    // Same binary upload mechanism as the video PUT — proven against R2. The
    // Content-Type must match what the URL was signed with (image/jpeg).
    const task = new File(uri).createUploadTask(uploadUrl, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'Content-Type': 'image/jpeg' },
    });
    await task.uploadAsync();
  } catch {
    // Poster is optional; ignore any failure.
  }
}

/** The playable video URL's poster URL, by the same key convention. `null` if no video. */
export function posterUrlFor(videoUrl: string | null | undefined): string | null {
  if (!videoUrl) return null;
  return videoUrl.replace(/\/videos\//, '/listings/').replace(/\.(mp4|webm)(\?.*)?$/i, '.jpg');
}

/** The caller's single (non-failed) video for a listing, or null. */
export async function getListingVideo(listingId: string): Promise<ListingVideo | null> {
  const { data, error } = await supabase.rpc('owner_get_listing_video', { p_listing_id: listingId });
  if (error || !data) return null;
  const row = data as ListingVideo;
  return { id: row.id, storage_url: row.storage_url, status: row.status };
}

export async function deleteListingVideo(mediaId: string): Promise<void> {
  const { error } = await supabase.rpc('owner_delete_listing_video', { p_media_id: mediaId });
  if (error) throw new Error(error.message);
}

/**
 * Resolves a video's stored R2 object key to a playable URL. Reuses the same
 * resolver (and EXPO_PUBLIC_MEDIA_CDN_BASE hook) as image resolution, exactly
 * like the tenant-facing gallery does for `Property.video`.
 */
export function videoUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  return resolveMediaUrl(key);
}

/** Reads the `{ error }` code out of a non-2xx Edge Function response body. */
async function functionErrorCode(error: FunctionsHttpError): Promise<string | null> {
  try {
    const body = (await error.context.json()) as { error?: unknown };
    return typeof body?.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
}

/**
 * Maps a failed `functions.invoke` into a user-facing error. Distinguishes a
 * transport failure (the service was never reached — retryable on the user's
 * side) from the function responding with an error status (reached, but failed
 * server-side — not the user's connection).
 */
async function invokeError(error: unknown): Promise<VideoUploadError> {
  if (error instanceof FunctionsFetchError) {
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
    ? 'This listing already has a video. Delete it before adding a new one.'
    : "Couldn't start the upload. Try again.";
}
