import { File, UploadType } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import type { RecoveredAsset } from '@/lib/pending-capture';
import { launchCameraFor } from '@/services/camera';
import type { ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';
import { MAX_EVIDENCE_BYTES, toSubmission, type VerificationForm } from '@/lib/verification';

/**
 * Verification, the lister's side (S3.4 service, S3.6 screens): an ID for an individual, a trade licence for an agency. Document
 * photos go straight to the PRIVATE bucket with a presigned PUT whose key the server mints (`identity.requestEvidenceUpload`), then
 * `identity.submitVerification` sends the keys. Nothing here is a public URL: a document photo is never shown from a CDN.
 */

export type MyVerifications = ContractOutputs['identity.listMyVerifications'];
export type VerificationItem = MyVerifications['items'][number];

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export async function fetchMyVerifications(): Promise<MyVerifications> {
  return unwrap(await apiClient.contract('identity.listMyVerifications'));
}

/** A photo of a document, on the device and ready to upload. */
export interface EvidencePhoto {
  uri: string;
  mimeType: 'image/jpeg';
  sizeBytes: number;
}

/** Long edge, in pixels. A document is read by a person, so this keeps the print legible without a multi-megabyte file. */
const MAX_EDGE = 2200;

async function toEvidence(asset: ImagePicker.ImagePickerAsset): Promise<EvidencePhoto | null> {
  if (!asset.uri) return null;
  const longEdge = Math.max(asset.width ?? 0, asset.height ?? 0);
  const actions: ImageManipulator.Action[] =
    longEdge > MAX_EDGE ? [{ resize: asset.width >= asset.height ? { width: MAX_EDGE } : { height: MAX_EDGE } }] : [];
  const out = await ImageManipulator.manipulateAsync(asset.uri, actions, { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG });
  const size = new File(out.uri).size ?? 0;
  return { uri: out.uri, mimeType: 'image/jpeg', sizeBytes: size };
}

export type CaptureResult = { photo: EvidencePhoto } | { cancelled: true } | { denied: 'camera' | 'library' };

/** Open the camera for a document. The permission prompt is the system's; a refusal comes back as `denied`, not an error. */
export async function captureEvidence(kind: string): Promise<CaptureResult> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return { denied: 'camera' };
  const result = await launchCameraFor({ kind: 'evidence', id: kind }, { mediaTypes: ['images'], quality: 1 });
  if (result.canceled || !result.assets[0]) return { cancelled: true };
  const photo = await toEvidence(result.assets[0]);
  return photo ? { photo } : { cancelled: true };
}

export const recoveredEvidence = (assets: RecoveredAsset[]): Promise<EvidencePhoto | null> => toEvidence(assets[0] as ImagePicker.ImagePickerAsset);

/** Choose a photo of a document that is already on the device. */
export async function pickEvidence(): Promise<CaptureResult> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return { denied: 'library' };
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled || !result.assets[0]) return { cancelled: true };
  const photo = await toEvidence(result.assets[0]);
  return photo ? { photo } : { cancelled: true };
}

/** Upload one document photo to the private bucket; returns the object key the server minted. */
export async function uploadEvidence(photo: EvidencePhoto): Promise<string> {
  if (photo.sizeBytes > MAX_EVIDENCE_BYTES) throw { message: 'file_too_large' };
  const slot = unwrap(await apiClient.contract('identity.requestEvidenceUpload', { content_type: photo.mimeType, size_bytes: photo.sizeBytes }));
  const task = new File(photo.uri).createUploadTask(slot.upload_url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: { 'Content-Type': slot.content_type },
  });
  const result = await task.uploadAsync();
  if (!result || result.status < 200 || result.status >= 300) throw { message: 'evidence_not_uploaded' };
  return slot.key;
}

/** Upload every photo, then submit. A failed upload stops before anything is submitted. */
export async function submitVerificationWithPhotos(form: VerificationForm, photos: EvidencePhoto[]): Promise<VerificationItem> {
  const keys: string[] = [];
  for (const photo of photos) keys.push(await uploadEvidence(photo));
  return unwrap(await apiClient.contract('identity.submitVerification', toSubmission(form, keys)));
}
