/**
 * `engagement` — public surface.
 *
 * Re-export only what other modules may call. S5.2 (offers) and S5.3 (viewings) post their cards into a thread from SQL (`_offer_log`,
 * `_viewing_log`). The block question both ask before they act is `_pair_blocked` in SQL.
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

export {
  acceptOffer,
  counterOffer,
  declineOffer,
  getOffer,
  listOffers,
  loadOfferCores,
  rescindOffer,
  submitOffer,
  withdrawOffer,
} from './offers';
export type {
  ListOffersInput,
  OfferBox,
  OfferCore,
  OfferDetail,
  OfferEventValue,
  OfferEventView,
  OfferFilter,
  OfferStatusValue,
  OfferView,
  SubmitOfferInput,
} from './offers';

export {
  cancelViewing,
  completeViewing,
  confirmViewing,
  declineViewing,
  getViewing,
  getViewingCalendar,
  listViewings,
  loadViewingCores,
  markViewingNoShow,
  requestViewing,
  rescheduleViewing,
} from './viewings';
export type {
  ListViewingsInput,
  RequestViewingInput,
  ViewingBox,
  ViewingCore,
  ViewingDetail,
  ViewingEventValue,
  ViewingEventView,
  ViewingFilter,
  ViewingStatusValue,
  ViewingView,
} from './viewings';

export { revealPhone, getContactPreferences, setContactPreferences, listingContactChannels } from './contact';
export type { ContactChannelValue, ContactPreferences, RevealPhoneInput, RevealedPhone, SetContactPreferencesInput } from './contact';

export { getListingAnalytics, listMyListingStats, recordListingEvents } from './analytics';
export type {
  BenchmarkNumbers,
  CounterWindows,
  EventSourceValue,
  ListingAnalytics,
  ListingEventInput,
  ListingStatsRow,
  ListingTrend,
  TrendPoint,
} from './analytics';

export { listReportedConversations, readReportedConversation, resolveReportedConversation } from './moderation';
export type { ReportedConversation, ReportedMessage } from './moderation';

export {
  canSendIn,
  CONVERSATION_STATUSES,
  OFFER_EDGES,
  OFFER_STATUSES,
  OFFER_TERMINAL,
  VIEWING_EDGES,
  VIEWING_STATUSES,
  VIEWING_TERMINAL,
} from './transitions';
export type { ConversationStatus, OfferStatus, ViewingStatus } from './transitions';

export {
  DIGEST_AFTER_HOURS,
  INBOX_BOXES,
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_LIMITS,
  MESSAGE_MAX_ATTACHMENTS,
  MESSAGE_MAX_LENGTH,
  MESSAGE_REPORT_REASONS,
  OFFER_DEFAULT_COUNTER_CAP,
  OFFER_DEFAULT_RESPONSE_HOURS,
  OFFER_LIMITS,
  PUSH_DEBOUNCE_SECONDS,
  detectSafetyHint,
  formatViewingWhen,
  isOfferAmountInBand,
  offerActionsFor,
  offerAmountBand,
  validateOfferDraft,
  VIEWING_LIMITS,
  buildViewingIcs,
  validateViewingSlots,
  viewingActionsFor,
} from './rules';
export type { InboxBox, MessageReportReason, OfferActions, OfferDraft, OfferDraftError, SafetyHint, ViewingActions, ViewingSlot, ViewingSlotError } from './rules';
