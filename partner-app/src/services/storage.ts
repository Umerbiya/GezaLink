import { decode } from 'base64-arraybuffer';
import * as ImagePicker from 'expo-image-picker';

import { supabase } from '@/lib/supabase';

const BUCKET = 'media';

/**
 * Uploads a picked asset to Supabase Storage and returns the object key.
 * Broker uploads (listing photos, application documents) are namespaced by folder.
 */
export async function uploadAsset(
  asset: ImagePicker.ImagePickerAsset,
  folder: string,
): Promise<string> {
  const ext = (asset.fileName?.split('.').pop() ?? asset.uri.split('.').pop() ?? 'jpg').toLowerCase();
  const key = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  // Expo gives a file URI; read it as base64 via fetch → blob → arrayBuffer alternative.
  const res = await fetch(asset.uri);
  const arrayBuffer = await res.arrayBuffer();

  const { error } = await supabase.storage.from(BUCKET).upload(key, arrayBuffer, {
    contentType: asset.mimeType ?? `image/${ext === 'jpg' ? 'jpeg' : ext}`,
    upsert: false,
  });
  if (error) throw error;
  return key;
}

/** base64 → object key (fallback path used when arrayBuffer is unavailable). */
export async function uploadBase64(base64: string, key: string, contentType: string): Promise<string> {
  const { error } = await supabase.storage.from(BUCKET).upload(key, decode(base64), {
    contentType,
    upsert: false,
  });
  if (error) throw error;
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
    quality: 0.7,
  });
  if (result.canceled || !result.assets.length) return null;
  return result.assets[0];
}
