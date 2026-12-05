/**
 * `@Gezalink/core-sdk/contracts` — every contract-first endpoint (R7).
 *
 * Add a module's contracts as one namespace here. The registry key
 * (`locations.listCities`) is the endpoint's name everywhere: the handler map in
 * `apps/api`, the generated client's `contract('locations.listCities')`, and the
 * OpenAPI `operationId`.
 */

import * as billing from './billing';
import * as engagement from './engagement';
import * as identity from './identity';
import * as listings from './listings';
import * as locations from './locations';
import * as notifications from './notifications';

export { defineEndpoint, UNIVERSAL_ERRORS, z } from './define';
export type {
  Endpoint,
  EndpointAuth,
  EndpointSpec,
  HttpMethod,
  InputOf,
  OutputOf,
  ParsedInputOf,
} from './define';

export const contracts = {
  'billing.applyBoost': billing.applyBoost,
  'billing.buyBoost': billing.buyBoost,
  'billing.cancelBoost': billing.cancelBoost,
  'billing.cancelOrder': billing.cancelOrder,
  'billing.checkout': billing.checkout,
  'billing.cancelPlan': billing.cancelPlan,
  'billing.downgradePlan': billing.downgradePlan,
  'billing.getBoostPlan': billing.getBoostPlan,
  'billing.getInvoiceDownload': billing.getInvoiceDownload,
  'billing.getMyPlan': billing.getMyPlan,
  'billing.getOrder': billing.getOrder,
  'billing.getPaymentInstructions': billing.getPaymentInstructions,
  'billing.getPricing': billing.getPricing,
  'billing.listMyInvoices': billing.listMyInvoices,
  'billing.listMyOrders': billing.listMyOrders,
  'billing.renewPlan': billing.renewPlan,
  'billing.requestReceiptUpload': billing.requestReceiptUpload,
  'billing.submitReceipt': billing.submitReceipt,
  'billing.subscribe': billing.subscribe,
  'billing.upgradePlan': billing.upgradePlan,
  'engagement.acceptOffer': engagement.acceptOffer,
  'engagement.blockUser': engagement.blockUser,
  'engagement.cancelViewing': engagement.cancelViewing,
  'engagement.completeViewing': engagement.completeViewing,
  'engagement.confirmViewing': engagement.confirmViewing,
  'engagement.counterOffer': engagement.counterOffer,
  'engagement.declineOffer': engagement.declineOffer,
  'engagement.declineViewing': engagement.declineViewing,
  'engagement.deleteMessage': engagement.deleteMessage,
  'engagement.editMessage': engagement.editMessage,
  'engagement.getConversation': engagement.getConversation,
  'engagement.getListingAnalytics': engagement.getListingAnalytics,
  'engagement.getOffer': engagement.getOffer,
  'engagement.getUnreadCount': engagement.getUnreadCount,
  'engagement.getViewing': engagement.getViewing,
  'engagement.getViewingCalendar': engagement.getViewingCalendar,
  'engagement.hideMessage': engagement.hideMessage,
  'engagement.listBlockedUsers': engagement.listBlockedUsers,
  'engagement.listConversations': engagement.listConversations,
  'engagement.listMessages': engagement.listMessages,
  'engagement.listMyListingStats': engagement.listMyListingStats,
  'engagement.listOffers': engagement.listOffers,
  'engagement.listViewings': engagement.listViewings,
  'engagement.markRead': engagement.markRead,
  'engagement.markViewingNoShow': engagement.markViewingNoShow,
  'engagement.openConversation': engagement.openConversation,
  'engagement.recordListingEvents': engagement.recordListingEvents,
  'engagement.reportMessage': engagement.reportMessage,
  'engagement.requestAttachmentUpload': engagement.requestAttachmentUpload,
  'engagement.requestViewing': engagement.requestViewing,
  'engagement.rescheduleViewing': engagement.rescheduleViewing,
  'engagement.rescindOffer': engagement.rescindOffer,
  'engagement.revealPhone': engagement.revealPhone,
  'engagement.sendMessage': engagement.sendMessage,
  'engagement.setArchived': engagement.setArchived,
  'engagement.setMuted': engagement.setMuted,
  'engagement.submitOffer': engagement.submitOffer,
  'engagement.unblockUser': engagement.unblockUser,
  'engagement.withdrawOffer': engagement.withdrawOffer,
  'identity.becomeAgency': identity.becomeAgency,
  'identity.getListingLister': identity.getListingLister,
  'identity.getMyAgency': identity.getMyAgency,
  'identity.getProfileBadges': identity.getProfileBadges,
  'identity.isAgencySlugAvailable': identity.isAgencySlugAvailable,
  'identity.listMyVerifications': identity.listMyVerifications,
  'identity.requestEvidenceUpload': identity.requestEvidenceUpload,
  'identity.submitVerification': identity.submitVerification,
  'identity.updateAgency': identity.updateAgency,
  'listings.addMedia': listings.addMedia,
  'listings.archive': listings.archive,
  'listings.cancelSubmission': listings.cancelSubmission,
  'listings.close': listings.close,
  'listings.create': listings.create,
  'listings.deleteMedia': listings.deleteMedia,
  'listings.getChecks': listings.getChecks,
  'listings.getMine': listings.getMine,
  'listings.getSubmitPlan': listings.getSubmitPlan,
  'listings.listMedia': listings.listMedia,
  'listings.listMine': listings.listMine,
  'listings.pause': listings.pause,
  'listings.previewChecks': listings.previewChecks,
  'listings.reopen': listings.reopen,
  'listings.renew': listings.renew,
  'listings.requestVideo': listings.requestVideo,
  'listings.resume': listings.resume,
  'listings.saveDraft': listings.saveDraft,
  'listings.setMediaOrder': listings.setMediaOrder,
  'listings.setPrimaryMedia': listings.setPrimaryMedia,
  'listings.submit': listings.submit,
  'listings.update': listings.update,
  'locations.listCities': locations.listCities,
  'locations.listSubCities': locations.listSubCities,
  'notifications.getPreferences': notifications.getPreferences,
  'notifications.setLocale': notifications.setLocale,
  'notifications.setPreference': notifications.setPreference,
} as const;

export type ContractName = keyof typeof contracts;
export const CONTRACT_NAMES = Object.keys(contracts) as ContractName[];
