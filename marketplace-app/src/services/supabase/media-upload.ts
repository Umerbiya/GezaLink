import { decode } from 'base64-arraybuffer';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { supabase } from '@/lib/supabase';

/**
 * Listing photos: pick from the library or camera, then upload to the public
 * Supabase Storage `media` bucket under `listings/{listingId}/...` and attach the
 * public URL via the `owner_add_listing_media` RPC (ownership-checked server-side).
 *
 * Uploads use base64 → ArrayBuffer (the reliable RN path; Blob upload is flaky on
 * Hermes), so photos are picked with `base64: true`.
 */

const BUCKET = 'media';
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

function extensionFor(mimeType: string): string {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('heic')) return 'heic';
  return 'jpg';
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
  const ext = extensionFor(photo.mimeType);
  const path = `listings/${listingId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, decode(photo.base64), { contentType: photo.mimeType, upsert: false });
  if (uploadError) {
    // Surface the stage so silent "photo failed" reports are diagnosable. A missing
    // bucket or storage.objects INSERT policy shows up here as an RLS/not-found error.
    throw new Error(`Storage upload failed: ${uploadError.message}`);
  }

  const { error: attachError } = await supabase.rpc('owner_add_listing_media', {
    p_listing_id: listingId,
    p_storage_url: path,
    p_is_primary: isPrimary,
    p_sort_order: sortOrder,
  });
  if (attachError) {
    throw new Error(`Attach photo failed: ${attachError.message}`);
  }

  return path;
}

/** The signed-in user's stored avatar object key (bare, not yet resolved to a URL), or `null`. */
export async function getMyAvatarUrl(): Promise<string | null> {
  const { data, error } = await supabase.rpc('get_my_avatar_url');
  if (error) return null;
  return (data as string | null) ?? null;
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
 * Upload a profile photo to `avatars/{auth.uid()}/...` and attach it via the
 * `update_my_avatar` RPC. Returns the bare object key.
 */
export async function uploadAvatarPhoto(userId: string, photo: LocalPhoto): Promise<string> {
  const ext = extensionFor(photo.mimeType);
  const path = `avatars/${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, decode(photo.base64), { contentType: photo.mimeType, upsert: false });
  if (uploadError) {
    throw new Error(`Storage upload failed: ${uploadError.message}`);
  }

  const { error: attachError } = await supabase.rpc('update_my_avatar', { p_avatar_url: path });
  if (attachError) {
    throw new Error(`Save avatar failed: ${attachError.message}`);
  }

  return path;
}

export { MAX_PHOTOS };
