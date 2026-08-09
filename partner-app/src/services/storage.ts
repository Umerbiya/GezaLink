import { decode } from 'base64-arraybuffer';
import { File, Paths, UploadType } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import { supabase } from '@/lib/supabase';

const BUCKET = 'media';

/**
 * Presigns and PUTs a WebP image DIRECTLY to Cloudflare R2 — no Supabase
 * Storage involvement (the same path videos use). The object key is minted
 * server-side by the presign action, never chosen by the client.
 *
 * @param base64  Raw base64 string (no data-URI prefix) of the WebP image.
 * @param presignAction  Which `presign-video-upload` action to invoke.
 * @returns       The R2 object key.
 */
async function uploadWebpToR2(
  base64: string,
  presignAction: 'presign_photo' | 'presign_avatar',
): Promise<string> {
  const { data, error } = await supabase.functions.invoke('presign-video-upload', {
    body: { action: presignAction, content_type: 'image/webp' },
  });
  const uploadUrl = (data as { upload_url?: string } | null)?.upload_url;
  const objectKey = (data as { object_key?: string } | null)?.object_key;
  if (error || !uploadUrl || !objectKey) {
    throw new Error('Could not start the image upload. Please try again.');
  }

  // Write the compressed WEBP to a temp file, then PUT it via the reliable
  // expo-file-system upload task (RN fetch with binary bodies is unreliable on
  // Hermes). The temp file is cleaned up regardless of outcome.
  const tmp = new File(Paths.cache, `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`);
  tmp.create();
  tmp.write(new Uint8Array(decode(base64)));
  try {
    const task = tmp.createUploadTask(uploadUrl, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'Content-Type': 'image/webp' },
    });
    const result = await task.uploadAsync();
    if (!result || result.status < 200 || result.status >= 300) {
      throw new Error(`Storage upload failed: ${result?.status}`);
    }
  } finally {
    try {
      tmp.delete();
    } catch {
      // best-effort temp cleanup
    }
  }
  return objectKey;
}

/**
 * Uploads a WebP-converted image. Listing photos (`folder === 'listings'`)
 * and the broker's own avatar (`folder === 'broker-avatars'`) go direct-to-R2;
 * every other folder (broker application docs) stays on Supabase Storage —
 * those are out of scope for the R2 photo migration.
 *
 * @param base64  Raw base64 string (no data-URI prefix) of the WebP image.
 * @param folder  Storage folder, e.g. "listings".
 * @returns       The object key.
 */
export async function uploadProcessedImage(
  base64: string,
  folder: string,
): Promise<string> {
  if (folder === 'listings') {
    return uploadWebpToR2(base64, 'presign_photo');
  }
  if (folder === 'broker-avatars') {
    return uploadWebpToR2(base64, 'presign_avatar');
  }

  const key = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`;
  const { error } = await supabase.storage.from(BUCKET).upload(key, decode(base64), {
    contentType: 'image/webp',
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

/** Take a single photo with the camera. Returns `null` if cancelled/denied. */
export async function takePhoto(): Promise<ImagePicker.ImagePickerAsset | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return null;
  const result = await ImagePicker.launchCameraAsync({
    quality: 1, // We compress ourselves in processImage()
    base64: true,
  });
  if (result.canceled || !result.assets.length) return null;
  return result.assets[0];
}
