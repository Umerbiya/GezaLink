'use server';

/**
 * `engagement` — Server Action wrappers (S5.1: the moderator's window onto a reported thread).
 *
 * The seeker's and lister's side of chat is the REST contracts (`engagement.*`, used by the Expo app) and, from S5.6, the portal's inbox.
 * A moderator has no REST endpoint on purpose: only the admin console reads a reported thread. Each action runs the service as the signed-in
 * staff member (`runAsSessionActor`) and the service asks the matrix (`conversation.read_reported` on the open-report fact, `report.resolve`);
 * the SQL function behind a read repeats the check and writes the audit row.
 *
 * A refusal is `FORBIDDEN` (matrix), or `CONFLICT` with the bare code in `message` (`forbidden` once no report is open, `not_found`).
 *
 * S5.6 adds the thread actions of the portal's inbox (`/inbox`): the same services the Expo app reaches through the REST contracts, run as the
 * signed-in member. The portal has no SSE connection to `apps/api`, so a thread refetches on an interval (`listMessagesAction`).
 *
 * S5.2 adds the offer actions of the portal's member screens (the composer on a listing, "My offers", "Offers received"). They are the same
 * services the Expo app reaches through the REST contracts, run as the signed-in member; a refusal carries the bare code in `message`.
 */

import { revalidatePath } from 'next/cache';

import { runAsSessionActor } from '../../session-actor';
import { getListingAnalytics, listMyListingStats } from './analytics';
import {
  blockUser,
  deleteMessage,
  editMessage,
  getConversation,
  getUnreadCount,
  hideMessage,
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
  type ListConversationsInput,
  type SendMessageInput,
} from './conversations';
import { getContactPreferences, revealPhone, setContactPreferences, type RevealPhoneInput, type SetContactPreferencesInput } from './contact';
import {
  acceptOffer,
  counterOffer,
  declineOffer,
  listOffers,
  rescindOffer,
  submitOffer,
  withdrawOffer,
  type ListOffersInput,
  type SubmitOfferInput,
} from './offers';
import {
  cancelViewing,
  completeViewing,
  confirmViewing,
  declineViewing,
  getViewing,
  getViewingCalendar,
  listViewings,
  markViewingNoShow,
  requestViewing,
  rescheduleViewing,
  type ListViewingsInput,
  type RequestViewingInput,
} from './viewings';
import { listReportedConversations, readReportedConversation, resolveReportedConversation } from './moderation';

const refresh = () => revalidatePath('/admin/moderation/reports');

export async function listReportedConversationsAction(input: { limit?: number } = {}) {
  return runAsSessionActor('listReportedConversations', (tx, actor) => listReportedConversations(tx, actor, input));
}

export async function readReportedConversationAction(input: { conversation_id: string; limit?: number }) {
  return runAsSessionActor('readReportedConversation', (tx, actor) => readReportedConversation(tx, actor, input));
}

export async function resolveReportedConversationAction(input: { conversation_id: string; outcome: 'resolved' | 'dismissed'; note?: string | null }) {
  const result = await runAsSessionActor('resolveReportedConversation', (tx, actor) => resolveReportedConversation(tx, actor, input));
  if (!result.error) refresh();
  return result;
}

// ---------------------------------------------------------------------------------------------
// Offers (S5.2): the member's screens
// ---------------------------------------------------------------------------------------------

const refreshOffers = () => {
  revalidatePath('/dashboard/offers');
  revalidatePath('/dashboard/offers/received');
};

export async function submitOfferAction(input: SubmitOfferInput) {
  const result = await runAsSessionActor('submitOffer', (tx, actor) => submitOffer(tx, actor, input));
  if (!result.error) refreshOffers();
  return result;
}

export async function listOffersAction(input: ListOffersInput) {
  return runAsSessionActor('listOffers', (tx, actor) => listOffers(tx, actor, input));
}

export async function counterOfferAction(input: { id: string; amount: number; note?: string | null }) {
  const result = await runAsSessionActor('counterOffer', (tx, actor) => counterOffer(tx, actor, input));
  if (!result.error) refreshOffers();
  return result;
}

export async function acceptOfferAction(input: { id: string }) {
  const result = await runAsSessionActor('acceptOffer', (tx, actor) => acceptOffer(tx, actor, input));
  if (!result.error) {
    refreshOffers();
    revalidatePath('/dashboard');
  }
  return result;
}

export async function declineOfferAction(input: { id: string; reason?: string | null }) {
  const result = await runAsSessionActor('declineOffer', (tx, actor) => declineOffer(tx, actor, input));
  if (!result.error) refreshOffers();
  return result;
}

export async function withdrawOfferAction(input: { id: string; note?: string | null }) {
  const result = await runAsSessionActor('withdrawOffer', (tx, actor) => withdrawOffer(tx, actor, input));
  if (!result.error) refreshOffers();
  return result;
}

export async function rescindOfferAction(input: { id: string; note?: string | null }) {
  const result = await runAsSessionActor('rescindOffer', (tx, actor) => rescindOffer(tx, actor, input));
  if (!result.error) {
    refreshOffers();
    revalidatePath('/dashboard');
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Viewings (S5.3): the member's screens
// ---------------------------------------------------------------------------------------------

const refreshViewings = () => {
  revalidatePath('/viewings');
  revalidatePath('/viewings/received');
};

export async function requestViewingAction(input: RequestViewingInput) {
  const result = await runAsSessionActor('requestViewing', (tx, actor) => requestViewing(tx, actor, input));
  if (!result.error) refreshViewings();
  return result;
}

export async function listViewingsAction(input: ListViewingsInput) {
  return runAsSessionActor('listViewings', (tx, actor) => listViewings(tx, actor, input));
}

export async function getViewingAction(input: { id: string }) {
  return runAsSessionActor('getViewing', (tx, actor) => getViewing(tx, actor, input));
}

export async function confirmViewingAction(input: { id: string; starts_at: string; meeting_note?: string | null }) {
  const result = await runAsSessionActor('confirmViewing', (tx, actor) => confirmViewing(tx, actor, input));
  if (!result.error) refreshViewings();
  return result;
}

export async function declineViewingAction(input: { id: string; reason?: string | null }) {
  const result = await runAsSessionActor('declineViewing', (tx, actor) => declineViewing(tx, actor, input));
  if (!result.error) refreshViewings();
  return result;
}

export async function rescheduleViewingAction(input: Parameters<typeof rescheduleViewing>[2]) {
  const result = await runAsSessionActor('rescheduleViewing', (tx, actor) => rescheduleViewing(tx, actor, input));
  if (!result.error) refreshViewings();
  return result;
}

export async function cancelViewingAction(input: { id: string; reason?: string | null }) {
  const result = await runAsSessionActor('cancelViewing', (tx, actor) => cancelViewing(tx, actor, input));
  if (!result.error) refreshViewings();
  return result;
}

export async function completeViewingAction(input: { id: string }) {
  const result = await runAsSessionActor('completeViewing', (tx, actor) => completeViewing(tx, actor, input));
  if (!result.error) refreshViewings();
  return result;
}

export async function markViewingNoShowAction(input: { id: string }) {
  const result = await runAsSessionActor('markViewingNoShow', (tx, actor) => markViewingNoShow(tx, actor, input));
  if (!result.error) refreshViewings();
  return result;
}

/** The `.ics` text of a confirmed viewing, for the portal's download route (`/api/viewings/<id>/calendar`). */
export async function getViewingCalendarAction(input: { id: string }) {
  return runAsSessionActor('getViewingCalendar', (tx, actor) => getViewingCalendar(tx, actor, input));
}

// ---------------------------------------------------------------------------------------------
// Contact reveal and lister analytics (S5.4)
// ---------------------------------------------------------------------------------------------

/** "Show phone" on the listing page: the one way to the lister's number (the cached page carries none). */
export async function revealPhoneAction(input: RevealPhoneInput) {
  return runAsSessionActor('revealPhone', (tx, actor) => revealPhone(tx, actor, input));
}

/** The member's own contact preferences (account settings). */
export async function getContactPreferencesAction() {
  return runAsSessionActor('getContactPreferences', (tx, actor) => getContactPreferences(tx, actor));
}

export async function setContactPreferencesAction(input: SetContactPreferencesInput) {
  return runAsSessionActor('setContactPreferences', (tx, actor) => setContactPreferences(tx, actor, input));
}

export async function listMyListingStatsAction() {
  return runAsSessionActor('listMyListingStats', (tx, actor) => listMyListingStats(tx, actor));
}

export async function getListingAnalyticsAction(input: { listing_id: string; days?: number }) {
  return runAsSessionActor('getListingAnalytics', (tx, actor) => getListingAnalytics(tx, actor, input));
}

// ---------------------------------------------------------------------------------------------
// The inbox (S5.6): the member's threads
// ---------------------------------------------------------------------------------------------

/** "Message" on a listing: opens the caller's thread (or returns the one that exists). */
export async function openConversationAction(input: { listing_id: string }) {
  return runAsSessionActor('openConversation', (tx, actor) => openConversation(tx, actor, input));
}

export async function listConversationsAction(input: ListConversationsInput = {}) {
  return runAsSessionActor('listConversations', (tx, actor) => listConversations(tx, actor, input));
}

/** The unread badge of the header and the account menu. */
export async function getUnreadCountAction() {
  return runAsSessionActor('getUnreadCount', (tx, actor) => getUnreadCount(tx, actor));
}

export async function getConversationAction(input: { id: string }) {
  return runAsSessionActor('getConversation', (tx, actor) => getConversation(tx, actor, input));
}

export async function listMessagesAction(input: { conversation_id: string; before?: string | null; limit?: number }) {
  return runAsSessionActor('listMessages', (tx, actor) => listMessages(tx, actor, input));
}

export async function sendMessageAction(input: SendMessageInput) {
  return runAsSessionActor('sendMessage', (tx, actor) => sendMessage(tx, actor, input));
}

export async function editMessageAction(input: { message_id: string; body: string }) {
  return runAsSessionActor('editMessage', (tx, actor) => editMessage(tx, actor, input));
}

export async function deleteMessageAction(input: { message_id: string }) {
  return runAsSessionActor('deleteMessage', (tx, actor) => deleteMessage(tx, actor, input));
}

export async function hideMessageAction(input: { message_id: string }) {
  return runAsSessionActor('hideMessage', (tx, actor) => hideMessage(tx, actor, input));
}

export async function reportMessageAction(input: { message_id: string; reason: Parameters<typeof reportMessage>[2]['reason']; note?: string | null }) {
  return runAsSessionActor('reportMessage', (tx, actor) => reportMessage(tx, actor, input));
}

export async function markReadAction(input: { conversation_id: string; message_id?: string | null }) {
  return runAsSessionActor('markRead', (tx, actor) => markRead(tx, actor, input));
}

export async function setArchivedAction(input: { conversation_id: string; archived: boolean }) {
  return runAsSessionActor('setArchived', (tx, actor) => setArchived(tx, actor, input));
}

export async function setMutedAction(input: { conversation_id: string; muted: boolean }) {
  return runAsSessionActor('setMuted', (tx, actor) => setMuted(tx, actor, input));
}

export async function blockUserAction(input: { user_id: string }) {
  return runAsSessionActor('blockUser', (tx, actor) => blockUser(tx, actor, input));
}

export async function unblockUserAction(input: { user_id: string }) {
  return runAsSessionActor('unblockUser', (tx, actor) => unblockUser(tx, actor, input));
}

/** A presigned PUT into the thread's private prefix; the browser uploads, then sends the key. */
export async function requestAttachmentUploadAction(input: { conversation_id: string; content_type: string; size_bytes: number }) {
  return runAsSessionActor('requestAttachmentUpload', (tx, actor) => requestAttachmentUpload(tx, actor, input));
}
