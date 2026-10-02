import { File, UploadType } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { apiClient } from '@/lib/api';
import { resolveMediaUrl } from '@/lib/media-url';

/**
 * Listing photos and avatars: pick from the library or camera, compress to WEBP,
 * then upload the bytes DIRECTLY to Cloudflare R2 via a presigned PUT
 * (`POST /v1/media/photo/presign` / `POST /v1/media/avatar/presign` —
 * `apps/api/src/routes/v1/media.ts`, replacing the `presign-video-upload` Edge
 * Function's `presign_photo`/`presign_avatar` actions). Listing photos are
 * attached via the `owner_add_listing_media` RPC (ownership-checked
 * server-side); avatars are attached via `update_my_avatar`.
 */

const MAX_PHOTOS = 10;

/** A locally-selected photo, not yet uploaded. */
export interface LocalPhoto {
  uri: string;
  base64: string;
  mimeType: string;
}

async function toLocalPhotos(assets: ImagePicker.ImagePickerAsset[]): Promise<LocalPhoto[]> {
  const processed: LocalPhoto[] = [];
  for (const a of assets) {
    if (!a.uri) continue;
    try {
      // Compress and convert to webp format to satisfy storage limits and mimetypes
      const manipResult = await ImageManipulator.manipulateAsync(
        a.uri,
        [],
        { compress: 0.8, format: ImageManipulator.SaveFormat.WEBP, base64: true }
      );
      if (manipResult.base64) {
        processed.push({
          uri: manipResult.uri,
          base64: manipResult.base64,
          mimeType: 'image/webp',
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
export async function takePhoto(): Promise<LocalPhoto | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return null;
  const result = await ImagePicker.launchCameraAsync({ quality: 0.7, base64: true });
  if (result.canceled) return null;
  const photos = await toLocalPhotos(result.assets);
  return photos[0] ?? null;
}

/**
 * Upload one photo for a listing and attach it. Returns the bare object key
 * (host-portable — resolved to a URL at read time via resolveMediaUrl).
 * `isPrimary` marks the listing cover; `sortOrder` orders the gallery.
 */
export async function uploadListingPhoto(
  listingId: string,
  photo: LocalPhoto,
  isPrimary: boolean,
  sortOrder: number,
): Promise<string> {
  // 1. Authorize (owns the listing) + presign a direct-to-R2 PUT. The server
  //    mints the object key; the client never chooses it.
  const { data, error } = await apiClient.request<{ upload_url: string; object_key: string }>(
    'POST',
    '/media/photo/presign',
    { listing_id: listingId, content_type: photo.mimeType },
  );
  if (error || !data?.upload_url || !data?.object_key) {
    throw new Error('Could not start the photo upload. Please try again.');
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
    throw new Error(`Storage upload failed: ${result?.status}`);
  }

  // 3. Attach the bare key via the existing ownership-checked RPC (unchanged).
  const { error: attachError } = await apiClient.call('owner_add_listing_media', {
    p_listing_id: listingId,
    p_storage_url: objectKey,
    p_is_primary: isPrimary,
    p_sort_order: sortOrder,
  });
  if (attachError) {
    throw new Error(`Attach photo failed: ${attachError.message}`);
  }

  return objectKey;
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
