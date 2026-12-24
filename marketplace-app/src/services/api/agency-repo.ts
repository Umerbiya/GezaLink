import type { ContractOutputs } from '@Gezalink/api-client';
import { File, UploadType } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { apiClient } from '@/lib/api';

/** The agency account (S6.4): the caller's own page, the URL-name check, create and edit. The doors are S3.5's SQL functions. */

export type MyAgency = NonNullable<ContractOutputs['identity.getMyAgency']['agency']>;
export interface AgencyForm {
  business_name: string;
  about_en: string | null;
  about_am: string | null;
  office_address: string | null;
  office_phone: string | null;
  website: string | null;
  languages: string[];
  sub_city_id: string | null;
  logo_key: string | null;
  cover_key: string | null;
}

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const fetchMyAgency = async (): Promise<MyAgency | null> => unwrap(await apiClient.contract('identity.getMyAgency', {})).agency;
export const checkAgencySlug = async (slug: string): Promise<boolean> => unwrap(await apiClient.contract('identity.isAgencySlugAvailable', { slug })).available;
export const createAgency = async (slug: string, form: AgencyForm) => unwrap(await apiClient.contract('identity.becomeAgency', { slug, ...form }));
export const saveAgency = async (form: AgencyForm): Promise<MyAgency> => unwrap(await apiClient.contract('identity.updateAgency', form));

export type AgencyImageKind = 'logo' | 'cover';

/** Long edge and crop per picture. Re-encoding to JPEG at this size stays far under the server's 5 MB cap. */
const IMAGE_SHAPE: Record<AgencyImageKind, { aspect: [number, number]; maxEdge: number }> = {
  logo: { aspect: [1, 1], maxEdge: 800 },
  cover: { aspect: [16, 9], maxEdge: 1600 },
};

/** One photo from the library, cropped and resized; `null` when cancelled. Throws `library_denied` without permission. */
export async function pickAgencyImage(kind: AgencyImageKind): Promise<{ uri: string } | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw { message: 'library_denied' };
  const { aspect, maxEdge } = IMAGE_SHAPE[kind];
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect, quality: 1 });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset?.uri) return null;
  const longEdge = Math.max(asset.width ?? 0, asset.height ?? 0);
  const actions: ImageManipulator.Action[] =
    longEdge > maxEdge ? [{ resize: asset.width >= asset.height ? { width: maxEdge } : { height: maxEdge } }] : [];
  const out = await ImageManipulator.manipulateAsync(asset.uri, actions, { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG });
  return { uri: out.uri };
}

/** Uploads to the slot the server mints and returns the key to save with the page. */
export async function uploadAgencyImage(kind: AgencyImageKind, image: { uri: string }): Promise<string> {
  const size = new File(image.uri).size ?? 0;
  const slot = unwrap(await apiClient.contract('identity.requestAgencyImageUpload', { kind, content_type: 'image/jpeg', size_bytes: size }));
  const task = new File(image.uri).createUploadTask(slot.upload_url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: { 'Content-Type': slot.content_type },
  });
  const uploaded = await task.uploadAsync();
  if (!uploaded || uploaded.status < 200 || uploaded.status >= 300) throw { message: 'upload_failed' };
  return slot.key;
}
