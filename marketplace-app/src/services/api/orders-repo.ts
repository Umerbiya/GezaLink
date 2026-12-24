import { File, UploadType } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import type { RecoveredAsset } from '@/lib/pending-capture';
import { launchCameraFor } from '@/services/camera';
import { sha256Hex, type ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * A posting fee's payment (S4.4): the order's instructions, the receipt and the cancel. Every call is a contract-first endpoint
 * (`packages/core-sdk/src/contracts/billing.ts`); a failure is the client's `{ message }` error with the bare code, shown through
 * `listingErrorMessage`. The receipt goes straight to the PRIVATE bucket with a presigned PUT whose key the server mints
 * (`billing.requestReceiptUpload`), then `billing.submitReceipt` reports it with its SHA-256 (Finance's duplicate flag). A receipt
 * is a photo or a screenshot here; a PDF receipt is uploaded from the web.
 */

export type PaymentInstructions = ContractOutputs['billing.getPaymentInstructions'];
export type OrderView = ContractOutputs['billing.getOrder'];

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const fetchPaymentInstructions = async (id: string): Promise<PaymentInstructions> =>
  unwrap(await apiClient.contract('billing.getPaymentInstructions', { id }));

export const fetchMyOrders = async (): Promise<OrderView[]> => unwrap(await apiClient.contract('billing.listMyOrders', {})).items;

export const cancelOrder = async (id: string): Promise<OrderView> => unwrap(await apiClient.contract('billing.cancelOrder', { id }));

/** A photo of a receipt, on the device and ready to upload. */
export interface ReceiptPhoto {
  uri: string;
  mimeType: 'image/jpeg';
  sizeBytes: number;
}

/** Long edge, in pixels: a bank receipt is read by a person, so this keeps the print legible without a multi-megabyte file. */
const MAX_EDGE = 2000;
export const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;

async function toReceipt(asset: ImagePicker.ImagePickerAsset): Promise<ReceiptPhoto | null> {
  if (!asset.uri) return null;
  const longEdge = Math.max(asset.width ?? 0, asset.height ?? 0);
  const actions: ImageManipulator.Action[] =
    longEdge > MAX_EDGE ? [{ resize: asset.width >= asset.height ? { width: MAX_EDGE } : { height: MAX_EDGE } }] : [];
  const out = await ImageManipulator.manipulateAsync(asset.uri, actions, { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG });
  return { uri: out.uri, mimeType: 'image/jpeg', sizeBytes: new File(out.uri).size ?? 0 };
}

export type PickResult = { photo: ReceiptPhoto } | { cancelled: true } | { denied: 'camera' | 'library' };

/** A screenshot or photo of the receipt that is already on the device. */
export async function pickReceipt(): Promise<PickResult> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return { denied: 'library' };
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled || !result.assets[0]) return { cancelled: true };
  const photo = await toReceipt(result.assets[0]);
  return photo ? { photo } : { cancelled: true };
}

/** Photograph a paper receipt. */
export async function captureReceipt(orderId: string): Promise<PickResult> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return { denied: 'camera' };
  const result = await launchCameraFor({ kind: 'receipt', id: orderId }, { mediaTypes: ['images'], quality: 1 });
  if (result.canceled || !result.assets[0]) return { cancelled: true };
  const photo = await toReceipt(result.assets[0]);
  return photo ? { photo } : { cancelled: true };
}

export const recoveredReceipt = (assets: RecoveredAsset[]): Promise<ReceiptPhoto | null> => toReceipt(assets[0] as ImagePicker.ImagePickerAsset);

export interface ReceiptDetails {
  payerName: string;
  payerBank?: string;
  /** ISO 8601 instant. */
  paidAt: string;
  bankReference?: string;
}

/** Uploads the photo and reports it. A failed upload stops before anything is reported; the order moves to `payment_submitted`. */
export async function sendReceipt(orderId: string, photo: ReceiptPhoto, details: ReceiptDetails): Promise<OrderView> {
  if (photo.sizeBytes > MAX_RECEIPT_BYTES) throw { message: 'file_too_large' };
  const slot = unwrap(
    await apiClient.contract('billing.requestReceiptUpload', { id: orderId, content_type: photo.mimeType, size_bytes: photo.sizeBytes }),
  );
  const sha256 = sha256Hex(new Uint8Array(await new File(photo.uri).arrayBuffer()));
  const task = new File(photo.uri).createUploadTask(slot.upload_url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: { 'Content-Type': slot.content_type },
  });
  const uploaded = await task.uploadAsync();
  if (!uploaded || uploaded.status < 200 || uploaded.status >= 300) throw { message: 'receipt_not_uploaded' };
  return unwrap(
    await apiClient.contract('billing.submitReceipt', {
      id: orderId,
      storage_key: slot.key,
      sha256,
      payer_name: details.payerName.trim(),
      paid_at: details.paidAt,
      ...(details.payerBank?.trim() ? { payer_bank: details.payerBank.trim() } : {}),
      ...(details.bankReference?.trim() ? { bank_reference: details.bankReference.trim() } : {}),
    }),
  );
}
