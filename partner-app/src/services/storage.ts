import { decode } from 'base64-arraybuffer';
import { File, Paths, UploadType } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import { apiClient } from '@/lib/api';
import { resolveMediaUrl } from '@/lib/media-url';

/**
 * Presigns and PUTs a WebP image DIRECTLY to Cloudflare R2 — no Supabase
 * Storage involvement (the same path videos use). The object key is minted
 * server-side by the presign route, never chosen by the client.
 *
 * @param base64  Raw base64 string (no data-URI prefix) of the WebP image.
 * @param presignPath  Which `/v1/media/*` presign route to call.
 * @returns       The R2 object key.
 */
async function uploadWebpToR2(
  base64: string,
  presignPath: '/media/photo/presign' | '/media/avatar/presign',
): Promise<string> {
  const { data, error } = await apiClient.request<{ upload_url: string; object_key: string }>(
    'POST',
    presignPath,
    { content_type: 'image/webp' },
  );
  if (error || !data?.upload_url || !data?.object_key) {
    throw new Error('Could not start the image upload. Please try again.');
  }
  await putBase64ToR2(base64, data.upload_url, 'image/webp');
  return data.object_key;
}

/**
 * Presigns and PUTs a document image straight to R2's private `docs` bucket
 * via `/v1/documents/presign` — the Phase 8 replacement for the old
 * `supabase.storage.from('media').upload(...)` fallback branch this app used
 * for anything that wasn't a listing photo or an avatar (signed-agreement
 * photos, broker-application documents, deal-closure documents).
 *
 * The server only knows two purposes: `agreement_photo` (requires
 * `agreementId`, and re-checks the caller is that agreement's `filled_by_id`)
 * and `broker_application` (any authenticated caller, into their own
 * `submissions/documents/{uid}` folder). Everything else this app uploads
 * that isn't an agreement photo — broker-application docs, deal-closure
 * documents — goes through `broker_application` as the closest available
 * "any other private document" purpose; there is no third purpose on the
 * server for a folder like `deals/documents` to map to more precisely.
 */
async function uploadDocumentToR2(
  base64: string,
  purpose: 'agreement_photo' | 'broker_application',
  opts?: { agreementId?: string; contentType?: string },
): Promise<string> {
  const contentType = opts?.contentType ?? 'image/webp';
  const { data, error } = await apiClient.request<{ upload_url: string; object_key: string }>(
    'POST',
    '/documents/presign',
    { purpose, agreement_id: opts?.agreementId ?? null, content_type: contentType },
  );
  if (error || !data?.upload_url || !data?.object_key) {
    throw new Error('Could not start the upload. Please try again.');
  }
  await putBase64ToR2(base64, data.upload_url, contentType);
  return data.object_key;
}

/**
 * Writes base64 bytes to a temp file, then PUTs it via the reliable
 * expo-file-system upload task (RN fetch with binary bodies is unreliable on
 * Hermes). The temp file is cleaned up regardless of outcome.
 */
async function putBase64ToR2(base64: string, uploadUrl: string, contentType: string): Promise<void> {
  const tmp = new File(Paths.cache, `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  tmp.create();
  tmp.write(new Uint8Array(decode(base64)));
  try {
    const task = tmp.createUploadTask(uploadUrl, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'Content-Type': contentType },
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
}

/**
 * Uploads a WebP-converted image. Listing photos (`folder === 'listings'`)
 * and the broker's own avatar (`folder === 'broker-avatars'`) go direct-to-R2
 * public bucket; every other folder (broker application docs, deal-closure
 * documents) goes to the private docs bucket via `uploadDocumentToR2`.
 *
 * @param base64  Raw base64 string (no data-URI prefix) of the WebP image.
 * @param folder  Storage folder, e.g. "listings".
 * @returns       The object key.
 */
export async function uploadProcessedImage(base64: string, folder: string): Promise<string> {
  if (folder === 'listings') {
    return uploadWebpToR2(base64, '/media/photo/presign');
  }
  if (folder === 'broker-avatars') {
    return uploadWebpToR2(base64, '/media/avatar/presign');
  }
  return uploadDocumentToR2(base64, 'broker_application');
}

/**
 * Uploads a signed-agreement photo for a specific agreement. Separate from
 * `uploadProcessedImage` because the server key is minted from the real
 * `agreementId` (and authorized against it), not from a generic folder path.
 */
export async function uploadAgreementPhotoToR2(agreementId: string, base64Webp: string): Promise<string> {
  return uploadDocumentToR2(base64Webp, 'agreement_photo', { agreementId });
}

/** base64 → object key. Kept for API parity; currently unused in this app. */
export async function uploadBase64(base64: string, _key: string, contentType: string): Promise<string> {
  return uploadDocumentToR2(base64, 'broker_application', { contentType });
}

/** Resolve a stored object key to a public display URL. */
export function publicUrl(key: string | null | undefined): string | null {
  return resolveMediaUrl(key);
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
