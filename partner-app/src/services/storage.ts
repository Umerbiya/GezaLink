import { decode } from 'base64-arraybuffer';
import * as ImagePicker from 'expo-image-picker';

import { supabase } from '@/lib/supabase';

const BUCKET = 'media';

/**
 * Uploads a watermarked, WebP-converted image to Supabase Storage.
 * Accepts the base64 string directly from manipulateAsync — no file:// fetch needed.
 *
 * @param base64  Raw base64 string (no data-URI prefix) of the WebP image.
 * @param folder  Storage folder, e.g. "listings".
 * @returns       The Supabase object key.
 */
export async function uploadProcessedImage(
  base64: string,
  folder: string,
): Promise<string> {
  const key = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`;

  const { error } = await supabase.storage.from(BUCKET).upload(key, decode(base64), {
    contentType: 'image/webp',
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return key;
}

/**
 * @deprecated Use uploadProcessedImage() instead.
 * Kept for UploadField (single-doc uploads like broker documents) which
 * don't go through the watermark pipeline.
 */
export async function uploadAsset(
  asset: ImagePicker.ImagePickerAsset,
  folder: string,
): Promise<string> {
  const ext = (asset.fileName?.split('.').pop() ?? asset.uri.split('.').pop() ?? 'jpg').toLowerCase();
  const key = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  // Correct MIME type: "image/jpeg", not "images/jpeg"
  const contentType = asset.mimeType?.startsWith('image/')
    ? asset.mimeType
    : `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  let buffer: ArrayBuffer;
  if (asset.base64) {
    buffer = decode(asset.base64);
  } else {
    const res = await fetch(asset.uri);
    buffer = await res.arrayBuffer();
  }

  const { error } = await supabase.storage.from(BUCKET).upload(key, buffer, {
    contentType,
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return key;
}

/** base64 → object key (fallback path used when arrayBuffer is unavailable). */
export async function uploadBase64(base64: string, key: string, contentType: string): Promise<string> {
  const { error } = await supabase.storage.from(BUCKET).upload(key, decode(base64), {
    contentType,
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return key;
}

/** Resolve a stored object key to a public display URL. */
export function publicUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  if (key.startsWith('http')) return key;
  const base = process.env.EXPO_PUBLIC_MEDIA_CDN_BASE;
  if (base) return `${base.replace(/\/$/, '')}/${key}`;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(key);
  return data.publicUrl;
}

export async function pickImage(): Promise<ImagePicker.ImagePickerAsset | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1, // We compress ourselves in processImage()
    base64: true,
  });
  if (result.canceled || !result.assets.length) return null;
  return result.assets[0];
}

/**
 * Open the system image picker with multi-selection enabled.
 * Returns up to `limit` selected assets, or an empty array if cancelled.
 */
export async function pickImages(limit = 10): Promise<ImagePicker.ImagePickerAsset[]> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return [];
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: limit,
    quality: 1, // We compress ourselves in processImage()
    base64: true,
  });
  if (result.canceled) return [];
  return result.assets;
}
