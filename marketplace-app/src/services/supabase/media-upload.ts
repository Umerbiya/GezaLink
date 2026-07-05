import { decode } from 'base64-arraybuffer';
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

function toLocalPhotos(assets: ImagePicker.ImagePickerAsset[]): LocalPhoto[] {
  return assets
    .filter((a) => a.base64)
    .map((a) => ({ uri: a.uri, base64: a.base64 as string, mimeType: a.mimeType ?? 'image/jpeg' }));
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
  return toLocalPhotos(result.assets);
}

/** Take a photo with the camera. Returns `null` if cancelled/denied. */
export async function takePhoto(): Promise<LocalPhoto | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return null;
  const result = await ImagePicker.launchCameraAsync({ quality: 0.7, base64: true });
  if (result.canceled) return null;
  return toLocalPhotos(result.assets)[0] ?? null;
}

function extensionFor(mimeType: string): string {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('heic')) return 'heic';
  return 'jpg';
}

/**
 * Upload one photo for a listing and attach it. Returns the public URL.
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
  if (uploadError) throw uploadError;

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  const publicUrl = data.publicUrl;

  const { error: attachError } = await supabase.rpc('owner_add_listing_media', {
    p_listing_id: listingId,
    p_storage_url: publicUrl,
    p_is_primary: isPrimary,
    p_sort_order: sortOrder,
  });
  if (attachError) throw attachError;

  return publicUrl;
}

export { MAX_PHOTOS };
