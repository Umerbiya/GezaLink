import { File, UploadType } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import type { ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';
import { LIMITS } from '@/lib/listing-wizard';
import { resolveMediaUrl } from '@/lib/media-url';
import type { RecoveredAsset } from '@/lib/pending-capture';
import { launchCameraFor } from '@/services/camera';

/**
 * Listing photos and avatars: pick from the library or camera, compress to WEBP,
 * then upload the bytes DIRECTLY to Cloudflare R2 via a presigned PUT
 * (`POST /v1/media/photo/presign` / `POST /v1/media/avatar/presign` —
 * `apps/api/src/routes/v1/media.ts`, replacing the `presign-video-upload` Edge
 * Function's `presign_photo`/`presign_avatar` actions). Listing photos are
 * attached via the `listings.addMedia` contract (ownership-checked
 * server-side); avatars are attached via `update_my_avatar`.
 */

/** A listing holds up to 20 photos (`LIMITS.maxPhotos`, the same as the service and the web wizard). */
const MAX_PHOTOS: number = LIMITS.maxPhotos;

/** A locally-selected photo, not yet uploaded. */
export interface LocalPhoto {
  uri: string;
  base64: string;
  mimeType: string;
  /** Pixels, when known: the wizard hints that a small or tall photo will sell less well. */
  width?: number;
  height?: number;
}

/**
 * Longest edge stored for a listing photo. A phone camera makes 4000 px or more, which is
 * 1 to 3 MB a file for a card that shows 200 px; 1600 px covers the full-screen lightbox on
 * any phone and keeps a photo to a few hundred KB. Never upscale: a smaller photo is kept as is.
 */
const MAX_PHOTO_EDGE = 1600;

async function toLocalPhotos(assets: ImagePicker.ImagePickerAsset[]): Promise<LocalPhoto[]> {
  const processed: LocalPhoto[] = [];
  for (const a of assets) {
    if (!a.uri) continue;
    try {
      // Compress and convert to webp format to satisfy storage limits and mimetypes
      const longest = Math.max(a.width ?? 0, a.height ?? 0);
      const isLandscape = (a.width ?? 0) >= (a.height ?? 0);
      const manipResult = await ImageManipulator.manipulateAsync(
        a.uri,
        longest > MAX_PHOTO_EDGE
          ? [{ resize: isLandscape ? { width: MAX_PHOTO_EDGE } : { height: MAX_PHOTO_EDGE } }]
          : [],
        { compress: 0.8, format: ImageManipulator.SaveFormat.WEBP, base64: true }
      );
      if (manipResult.base64) {
        processed.push({
          uri: manipResult.uri,
          base64: manipResult.base64,
          mimeType: 'image/webp',
          width: manipResult.width,
          height: manipResult.height,
        });
        continue;
      }
    } catch (err) {
      console.warn('Image manipulation failed, falling back to original:', err);
    }

    // Fallback to original if manipulation fails
    if (a.base64) {
      processed.push({
        uri: a.uri,
        base64: a.base64,
        mimeType: a.mimeType ?? 'image/jpeg',
        width: a.width,
        height: a.height,
      });
    }
  }
  return processed;
}

/** Pick up to `remaining` photos from the library. Returns `[]` if cancelled/denied. */
export async function pickFromLibrary(remaining = MAX_PHOTOS): Promise<LocalPhoto[]> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return [];
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: Math.max(1, remaining),
    quality: 0.7,
    base64: true,
  });
  if (result.canceled) return [];
  return await toLocalPhotos(result.assets);
}

/** Take a photo with the camera. Returns `null` if cancelled/denied. */
export async function takePhoto(listingId: string): Promise<LocalPhoto | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return null;
  const result = await launchCameraFor({ kind: 'listing', id: listingId }, { quality: 0.7, base64: true });
  if (result.canceled) return null;
  const photos = await toLocalPhotos(result.assets);
  return photos[0] ?? null;
}

/** Photos the camera returned to an app Android had killed (`lib/pending-capture.ts`), made ready like any other. */
export const recoveredPhotos = (assets: RecoveredAsset[]): Promise<LocalPhoto[]> => toLocalPhotos(assets as ImagePicker.ImagePickerAsset[]);

export type UploadedListingPhoto = ContractOutputs['listings.addMedia'];

/**
 * Upload one photo for a listing and attach it. Returns the new `listing_media` row (its `storage_url` is the bare object key,
 * host-portable and resolved to a URL at read time via resolveMediaUrl). `isPrimary` marks the listing cover; `sortOrder` orders
 * the gallery.
 */
export async function uploadListingPhoto(
  listingId: string,
  photo: LocalPhoto,
  isPrimary: boolean,
  sortOrder: number,
): Promise<UploadedListingPhoto> {
  // 1. Authorize (owns the listing) + presign a direct-to-R2 PUT. The server
  //    mints the object key; the client never chooses it.
  const { data, error } = await apiClient.request<{ upload_url: string; object_key: string }>(
    'POST',
    '/media/photo/presign',
    { listing_id: listingId, content_type: photo.mimeType },
  );
  if (error || !data?.upload_url || !data?.object_key) {
    throw error ?? { message: 'internal_error' };
  }
  const { upload_url: uploadUrl, object_key: objectKey } = data;

  // 2. PUT the compressed WEBP straight to R2 (expo-file-system upload task —
  //    the reliable RN binary path, same as the video upload).
  const task = new File(photo.uri).createUploadTask(uploadUrl, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: { 'Content-Type': photo.mimeType },
  });
  const result = await task.uploadAsync();
  if (!result || result.status < 200 || result.status >= 300) {
    throw { message: 'network_error' };
  }

  // 3. Attach the bare key through the ownership-checked contract.
  const attached = await apiClient.contract('listings.addMedia', {
    id: listingId,
    storage_url: objectKey,
    is_primary: isPrimary,
    sort_order: sortOrder,
  });
  if (attached.error) throw attached.error;
  return attached.data;
}

/** The signed-in user's stored avatar object key (bare, not yet resolved to a URL), or `null`. */
export async function getMyAvatarUrl(): Promise<string | null> {
  const { data, error } = await apiClient.call<string | null>('get_my_avatar_url');
  if (error) return null;
  return data ?? null;
}

/** Resolve a stored avatar key to a displayable URL (bare keys live in R2). */
export function resolveAvatarUrl(key: string): string {
  return resolveMediaUrl(key) ?? key;
}

/** Pick one photo from the library for use as a profile avatar. `null` if cancelled/denied. */
export async function pickAvatarPhoto(): Promise<LocalPhoto | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.7,
    base64: true,
  });
  if (result.canceled) return null;
  const photos = await toLocalPhotos(result.assets);
  return photos[0] ?? null;
}

/**
 * Upload a profile photo DIRECTLY to Cloudflare R2 via a presigned PUT (same
 * path as listing photos — no Supabase Storage involvement), under
 * `avatars/{caller-id}/` (key minted server-side), then attach it via the
 * `update_my_avatar` RPC. Returns the bare object key.
 */
export async function uploadAvatarPhoto(photo: LocalPhoto): Promise<string> {
  const { data, error } = await apiClient.request<{ upload_url: string; object_key: string }>(
    'POST',
    '/media/avatar/presign',
    { content_type: photo.mimeType },
  );
  if (error || !data?.upload_url || !data?.object_key) {
    throw new Error('Could not start the photo upload. Please try again.');
  }
  const { upload_url: uploadUrl, object_key: objectKey } = data;

  const task = new File(photo.uri).createUploadTask(uploadUrl, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: { 'Content-Type': photo.mimeType },
  });
  const result = await task.uploadAsync();
  if (!result || result.status < 200 || result.status >= 300) {
    throw new Error(`Storage upload failed: ${result?.status}`);
  }

  const { error: attachError } = await apiClient.call('update_my_avatar', { p_avatar_url: objectKey });
  if (attachError) {
    throw new Error(`Save avatar failed: ${attachError.message}`);
  }

  return objectKey;
}

export { MAX_PHOTOS };
