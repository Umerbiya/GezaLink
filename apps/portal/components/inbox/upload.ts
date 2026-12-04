import { requestAttachmentUploadAction } from '@Gezalink/api/modules/engagement/actions';

/** A failure with the bare code the chat copy map knows (`network_error`, `file_too_large`, ...). */
export class UploadError extends Error {}

/**
 * Uploads one photo to a thread's private prefix and returns the key `sendMessage` takes (S5.1: a presigned PUT, then the key). The
 * bytes go straight from the browser to the bucket, never through the portal.
 */
export async function uploadAttachment(conversationId: string, file: File): Promise<string> {
  let slot;
  try {
    slot = await requestAttachmentUploadAction({ conversation_id: conversationId, content_type: file.type, size_bytes: file.size });
  } catch {
    throw new UploadError('network_error');
  }
  if (slot.error || !slot.data) throw new UploadError(slot.error?.message ?? 'network_error');
  try {
    const put = await fetch(slot.data.upload_url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
    if (!put.ok) throw new Error(String(put.status));
  } catch {
    throw new UploadError('network_error');
  }
  return slot.data.key;
}
