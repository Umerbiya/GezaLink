/**
 * `engagement` — public surface.
 *
 * Re-export only what other modules may call. S5.2 (offers) and S5.3 (viewings) post their cards into a thread through here; the
 * block question they must ask before they act is `_pair_blocked` in SQL.
 */

export {
  blockUser,
  deleteMessage,
  editMessage,
  getConversation,
  getUnreadCount,
  hideMessage,
  listBlockedUsers,
  listConversations,
  listMessages,
  markRead,
  openConversation,
  reportMessage,
  requestAttachmentUpload,
  sendMessage,
  setArchived,
  setMuted,
  unblockUser,
} from './conversations';
export type {
  AttachmentUploadSlot,
  BlockedUser,
  ConversationDeps,
  ConversationHeader,
  ConversationStatusValue,
  ConversationView,
  Counterpart,
  ListConversationsInput,
  MessageKindValue,
  MessageView,
  SendMessageInput,
  SendMessageResult,
} from './conversations';

export { listReportedConversations, readReportedConversation, resolveReportedConversation } from './moderation';
export type { ReportedConversation, ReportedMessage } from './moderation';

export { canSendIn, CONVERSATION_STATUSES } from './transitions';
export type { ConversationStatus } from './transitions';

export {
  DIGEST_AFTER_HOURS,
  INBOX_BOXES,
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_LIMITS,
  MESSAGE_MAX_ATTACHMENTS,
  MESSAGE_MAX_LENGTH,
  MESSAGE_REPORT_REASONS,
  PUSH_DEBOUNCE_SECONDS,
  detectSafetyHint,
} from './rules';
export type { InboxBox, MessageReportReason, SafetyHint } from './rules';
