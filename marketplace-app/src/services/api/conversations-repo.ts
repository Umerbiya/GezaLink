import { File, UploadType } from 'expo-file-system';

import type { ContractInputs, ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * Messaging (S5.1, S5.6; spec `engagement.md` §1): every call is a contract-first endpoint (`packages/core-sdk/src/contracts/engagement.ts`).
 * One thread per (listing, seeker); a closed or blocked thread stays readable and refuses a send. A failure is the client's `{ message }` error
 * with the bare code, shown through `chatErrorMessage`. Images go straight to the thread's PRIVATE prefix: `uploadChatPhoto` asks for the
 * presigned PUT, uploads the bytes, and returns the key `sendMessage` takes.
 */

export type ConversationView = ContractOutputs['engagement.listConversations']['items'][number];
export type ConversationHeader = ContractOutputs['engagement.getConversation'];
export type MessageView = ContractOutputs['engagement.listMessages']['items'][number];
export type InboxBox = NonNullable<ContractInputs['engagement.listConversations']['box']>;
export type ReportReason = ContractInputs['engagement.reportMessage']['reason'];
export type SendResult = ContractOutputs['engagement.sendMessage'];

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const openConversation = async (listingId: string): Promise<{ conversation_id: string; created: boolean }> =>
  unwrap(await apiClient.contract('engagement.openConversation', { listing_id: listingId }));

export const fetchConversations = async (box: InboxBox, q?: string): Promise<ConversationView[]> =>
  unwrap(await apiClient.contract('engagement.listConversations', { box, q: q?.trim() || undefined, limit: 50 })).items;

export const fetchUnreadCount = async (): Promise<number> => unwrap(await apiClient.contract('engagement.getUnreadCount', {})).count;

export const fetchConversation = async (id: string): Promise<ConversationHeader> => unwrap(await apiClient.contract('engagement.getConversation', { id }));

export const fetchMessages = async (id: string, before?: string): Promise<{ items: MessageView[]; has_more: boolean }> =>
  unwrap(await apiClient.contract('engagement.listMessages', { id, before, limit: 50 }));

export const sendMessage = async (input: { conversationId: string; body: string | null; keys: string[]; clientId: string }): Promise<SendResult> =>
  unwrap(
    await apiClient.contract('engagement.sendMessage', {
      id: input.conversationId,
      body: input.body,
      attachment_keys: input.keys,
      client_id: input.clientId,
    }),
  );

export const editMessage = async (id: string, body: string): Promise<MessageView> => unwrap(await apiClient.contract('engagement.editMessage', { id, body })).message;
export const deleteMessage = async (id: string): Promise<MessageView> => unwrap(await apiClient.contract('engagement.deleteMessage', { id })).message;
export const hideMessage = async (id: string): Promise<void> => void unwrap(await apiClient.contract('engagement.hideMessage', { id }));
export const reportMessage = async (id: string, reason: ReportReason, note?: string): Promise<void> =>
  void unwrap(await apiClient.contract('engagement.reportMessage', { id, reason, note: note?.trim() || null }));

export const markRead = async (id: string, messageId?: string): Promise<void> =>
  void unwrap(await apiClient.contract('engagement.markRead', { id, message_id: messageId ?? null }));

export const setArchived = async (id: string, archived: boolean): Promise<void> => void unwrap(await apiClient.contract('engagement.setArchived', { id, archived }));
export const setMuted = async (id: string, muted: boolean): Promise<void> => void unwrap(await apiClient.contract('engagement.setMuted', { id, muted }));
export const blockUser = async (userId: string): Promise<void> => void unwrap(await apiClient.contract('engagement.blockUser', { id: userId }));
export const unblockUser = async (userId: string): Promise<void> => void unwrap(await apiClient.contract('engagement.unblockUser', { id: userId }));

/** Uploads one photo (already compressed to WebP) to a thread's private prefix and returns the key `sendMessage` takes. */
export async function uploadChatPhoto(conversationId: string, photo: { uri: string; mimeType: string; sizeBytes: number }): Promise<string> {
  const slot = unwrap(
    await apiClient.contract('engagement.requestAttachmentUpload', { id: conversationId, content_type: photo.mimeType, size_bytes: photo.sizeBytes }),
  );
  let status = 0;
  try {
    const task = new File(photo.uri).createUploadTask(slot.upload_url, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'Content-Type': photo.mimeType },
    });
    status = (await task.uploadAsync())?.status ?? 0;
  } catch {
    throw { message: 'network_error' };
  }
  if (status < 200 || status >= 300) throw { message: 'network_error' };
  return slot.key;
}
