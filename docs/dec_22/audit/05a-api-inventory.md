# API inventory (generated 2026-12-22 from `apps/api/openapi.json`)

164 operations. Request and response schemas and error codes are in `apps/api/openapi.json`; a freshness test (passing) holds it to the registry.

- **Web and admin consumers:** none of these. The portal calls `packages/api` in process (Server Actions), so parity is at the service level.
- **Mobile consumer:** the first two files in `marketplace-app/src` that reference the operation. `-` means none was found by text search (for direct routes this is a path match, so treat it as a lead, not proof).
- **Not listed:** `/v1/auth/*` (Better Auth), `/v1/events` (SSE) and `/internal/*`, where they are not in the OpenAPI file.

| Method | Path | Kind | Operation | Auth | Mobile consumer | Note |
|---|---|---|---|---|---|---|
| GET | `/agency-slugs/:slug` | contract | `identity.isAgencySlugAvailable` | session | services/api/agency-repo.ts |  |
| GET | `/boost/options` | v1 RPC | `get_boost_options` | session | - | 410 stub |
| GET | `/boost/requests` | v1 RPC | `get_my_boost_requests` | session | - | 410 stub |
| POST | `/boost/requests` | v1 RPC | `request_boost` | session | - | 410 stub |
| POST | `/boosts/:id/cancel` | contract | `billing.cancelBoost` | session | services/api/boost-repo.ts |  |
| GET | `/broker/status` | v1 RPC | `get_broker_status` | session | - |  |
| GET | `/conversations` | contract | `engagement.listConversations` | session | services/api/conversations-repo.ts |  |
| POST | `/conversations` | contract | `engagement.openConversation` | session | services/api/conversations-repo.ts |  |
| GET | `/conversations/:id` | contract | `engagement.getConversation` | session | services/api/conversations-repo.ts |  |
| POST | `/conversations/:id/archive` | contract | `engagement.setArchived` | session | services/api/conversations-repo.ts |  |
| POST | `/conversations/:id/attachment-upload` | contract | `engagement.requestAttachmentUpload` | session | services/api/conversations-repo.ts |  |
| GET | `/conversations/:id/messages` | contract | `engagement.listMessages` | session | services/api/conversations-repo.ts |  |
| POST | `/conversations/:id/messages` | contract | `engagement.sendMessage` | session | services/api/conversations-repo.ts |  |
| POST | `/conversations/:id/mute` | contract | `engagement.setMuted` | session | services/api/conversations-repo.ts |  |
| POST | `/conversations/:id/read` | contract | `engagement.markRead` | session | services/api/conversations-repo.ts |  |
| GET | `/favorites` | direct | `The caller's favorited listing ids` | session | services/api/favorites-repo.ts |  |
| PUT | `/favorites/:listingId` | direct | `Favorite a listing` | session | services/api/favorites-repo.ts |  |
| DELETE | `/favorites/:listingId` | direct | `Un-favorite a listing` | session | services/api/favorites-repo.ts |  |
| POST | `/find-me` | v1 RPC | `create_find_me_request` | public | - | 410 stub |
| GET | `/geography/cities` | v1 RPC | `list_cities` | public | - |  |
| GET | `/geography/sub-cities` | direct | `All sub-cities with their city name (view `mobile_sub_cities`)` | public | services/api/geography-repo.ts |  |
| GET | `/geography/sub-cities/active` | v1 RPC | `list_sub_cities` | public | - |  |
| GET | `/invoices/:id/download` | contract | `billing.getInvoiceDownload` | session | services/api/plan-repo.ts |  |
| POST | `/listing-events` | contract | `engagement.recordListingEvents` | session | services/api/contact-repo.ts |  |
| POST | `/listings` | contract | `listings.create` | session | - |  |
| GET | `/listings` | direct | `The marketplace feed (view `mobile_listings`)` | public | services/api/listings-repo.ts |  |
| POST | `/listings/draft` | contract | `listings.saveDraft` | session | services/api/my-listings-repo.ts |  |
| GET | `/listings/media` | direct | `Media rows for a batch of listings (`?ids=a,b,c`)` | public | services/api/listings-repo.ts |  |
| GET | `/listings/offer-counts` | v1 RPC | `get_public_offer_counts` | public | - |  |
| PATCH | `/listings/:id` | contract | `listings.update` | session | services/api/my-listings-repo.ts |  |
| GET | `/listings/:id` | direct | `One publicly-visible listing with its media` | public | services/api/listings-repo.ts |  |
| GET | `/listings/:id/analytics` | contract | `engagement.getListingAnalytics` | session | services/api/contact-repo.ts |  |
| POST | `/listings/:id/archive` | contract | `listings.archive` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/boost-order` | contract | `billing.buyBoost` | session | services/api/boost-repo.ts |  |
| POST | `/listings/:id/boosts` | contract | `billing.applyBoost` | session | services/api/boost-repo.ts |  |
| GET | `/listings/:id/boosts` | contract | `billing.getBoostPlan` | session | services/api/boost-repo.ts |  |
| POST | `/listings/:id/cancel-submission` | contract | `listings.cancelSubmission` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/checks` | contract | `listings.previewChecks` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/close` | contract | `listings.close` | session | services/api/my-listings-repo.ts |  |
| GET | `/listings/:id/contact-channels` | contract | `engagement.getListingContactChannels` | session | services/api/contact-repo.ts |  |
| POST | `/listings/:id/inquiries` | v1 RPC | `create_inquiry` | public | - | 410 stub |
| GET | `/listings/:id/lister` | contract | `identity.getListingLister` | session | services/api/lister-repo.ts |  |
| POST | `/listings/:id/media` | contract | `listings.addMedia` | session | services/api/my-listings-repo.ts, services/api/media-upload.ts |  |
| GET | `/listings/:id/media` | contract | `listings.listMedia` | session | services/api/my-listings-repo.ts, services/api/video-upload.ts |  |
| PUT | `/listings/:id/media/order` | contract | `listings.setMediaOrder` | session | services/api/my-listings-repo.ts |  |
| DELETE | `/listings/:id/media/:media_id` | contract | `listings.deleteMedia` | session | services/api/my-listings-repo.ts, services/api/video-upload.ts |  |
| PUT | `/listings/:id/media/:media_id/primary` | contract | `listings.setPrimaryMedia` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/offers` | contract | `engagement.submitOffer` | session | services/api/offers-repo.ts |  |
| POST | `/listings/:id/pause` | contract | `listings.pause` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/renew` | contract | `listings.renew` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/reopen` | contract | `listings.reopen` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/resume` | contract | `listings.resume` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/reveal-phone` | contract | `engagement.revealPhone` | session | services/api/contact-repo.ts |  |
| POST | `/listings/:id/submit` | contract | `listings.submit` | session | services/api/my-listings-repo.ts |  |
| GET | `/listings/:id/submit-plan` | contract | `listings.getSubmitPlan` | session | services/api/my-listings-repo.ts |  |
| POST | `/listings/:id/video` | contract | `listings.requestVideo` | session | services/api/video-upload.ts |  |
| POST | `/listings/:id/viewings` | contract | `engagement.requestViewing` | session | services/api/viewings-repo.ts |  |
| GET | `/locations/cities` | contract | `locations.listCities` | public | services/api/geography-repo.ts |  |
| GET | `/locations/sub-cities` | contract | `locations.listSubCities` | public | services/api/geography-repo.ts |  |
| DELETE | `/me` | contract | `identity.deleteMyAccount` | session | services/api/account-delete-repo.ts |  |
| POST | `/me/agency` | contract | `identity.becomeAgency` | session | services/api/agency-repo.ts |  |
| GET | `/me/agency` | contract | `identity.getMyAgency` | session | services/api/agency-repo.ts |  |
| PUT | `/me/agency` | contract | `identity.updateAgency` | session | services/api/agency-repo.ts |  |
| GET | `/me/blocks` | contract | `engagement.listBlockedUsers` | session | - |  |
| GET | `/me/contact-preferences` | contract | `engagement.getContactPreferences` | session | services/api/contact-repo.ts |  |
| PUT | `/me/contact-preferences` | contract | `engagement.setContactPreferences` | session | services/api/contact-repo.ts |  |
| GET | `/me/inbox/unread` | contract | `engagement.getUnreadCount` | session | services/api/conversations-repo.ts |  |
| GET | `/me/invoices` | contract | `billing.listMyInvoices` | session | services/api/plan-repo.ts |  |
| GET | `/me/listing-stats` | contract | `engagement.listMyListingStats` | session | services/api/contact-repo.ts |  |
| GET | `/me/listings` | contract | `listings.listMine` | session | services/api/my-listings-repo.ts |  |
| GET | `/me/listings/:id` | contract | `listings.getMine` | session | services/api/my-listings-repo.ts |  |
| GET | `/me/listings/:id/checks` | contract | `listings.getChecks` | session | services/api/my-listings-repo.ts |  |
| PUT | `/me/notification-locale` | contract | `notifications.setLocale` | session | services/api/notification-prefs-repo.ts |  |
| GET | `/me/notification-preferences` | contract | `notifications.getPreferences` | session | services/api/notification-prefs-repo.ts |  |
| PUT | `/me/notification-preferences` | contract | `notifications.setPreference` | session | services/api/notification-prefs-repo.ts |  |
| GET | `/me/offers` | contract | `engagement.listOffers` | session | services/api/offers-repo.ts |  |
| GET | `/me/orders` | contract | `billing.listMyOrders` | session | - |  |
| GET | `/me/plan` | contract | `billing.getMyPlan` | session | services/api/plan-repo.ts |  |
| POST | `/me/plan/cancel` | contract | `billing.cancelPlan` | session | services/api/plan-repo.ts |  |
| POST | `/me/plan/downgrade` | contract | `billing.downgradePlan` | session | services/api/plan-repo.ts |  |
| POST | `/me/plan/renew` | contract | `billing.renewPlan` | session | services/api/plan-repo.ts |  |
| POST | `/me/plan/subscribe` | contract | `billing.subscribe` | session | services/api/plan-repo.ts |  |
| POST | `/me/plan/upgrade` | contract | `billing.upgradePlan` | session | services/api/plan-repo.ts |  |
| GET | `/me/verifications` | contract | `identity.listMyVerifications` | session | services/api/verification-repo.ts |  |
| POST | `/me/verifications` | contract | `identity.submitVerification` | session | services/api/verification-repo.ts |  |
| POST | `/me/verifications/uploads` | contract | `identity.requestEvidenceUpload` | session | services/api/verification-repo.ts |  |
| GET | `/me/viewings` | contract | `engagement.listViewings` | session | services/api/viewings-repo.ts |  |
| DELETE | `/messages/:id` | contract | `engagement.deleteMessage` | session | services/api/conversations-repo.ts |  |
| PATCH | `/messages/:id` | contract | `engagement.editMessage` | session | services/api/conversations-repo.ts |  |
| POST | `/messages/:id/hide` | contract | `engagement.hideMessage` | session | services/api/conversations-repo.ts |  |
| POST | `/messages/:id/report` | contract | `engagement.reportMessage` | session | services/api/conversations-repo.ts |  |
| GET | `/notifications` | v1 RPC | `get_my_notifications` | session | - |  |
| POST | `/notifications/push-token` | v1 RPC | `register_push_token` | session | services/api/notifications-repo.ts |  |
| POST | `/notifications/read-all` | v1 RPC | `mark_all_notifications_read` | session | services/api/notifications-repo.ts |  |
| DELETE | `/notifications/:id` | v1 RPC | `delete_notification` | session | services/api/notifications-repo.ts |  |
| POST | `/notifications/:id/read` | v1 RPC | `mark_notification_read` | session | services/api/notifications-repo.ts |  |
| GET | `/offers` | v1 RPC | `get_my_offers` | session | - | 410 stub |
| POST | `/offers` | v1 RPC | `submit_offer` | session | - |  |
| GET | `/offers/:id` | contract | `engagement.getOffer` | session | services/api/offers-repo.ts |  |
| POST | `/offers/:id/accept` | contract | `engagement.acceptOffer` | session | services/api/offers-repo.ts |  |
| POST | `/offers/:id/confirm` | v1 RPC | `confirm_offer_draft` | session | - | 410 stub |
| GET | `/offers/:id/contact` | v1 RPC | `get_offer_contact` | session | - | 410 stub |
| POST | `/offers/:id/counter` | contract | `engagement.counterOffer` | session | services/api/offers-repo.ts |  |
| POST | `/offers/:id/decline` | contract | `engagement.declineOffer` | session | services/api/offers-repo.ts |  |
| POST | `/offers/:id/fall-through` | v1 RPC | `report_fall_through` | session | - | 410 stub |
| POST | `/offers/:id/rescind` | contract | `engagement.rescindOffer` | session | services/api/offers-repo.ts |  |
| POST | `/offers/:id/respond` | v1 RPC | `respond_offer` | session | - |  |
| POST | `/offers/:id/retract` | contract | `engagement.withdrawOffer` | session | services/api/offers-repo.ts |  |
| GET | `/offers/:id/thread` | v1 RPC | `get_offer_thread` | session | - | 410 stub |
| POST | `/offers/:id/withdraw` | v1 RPC | `withdraw_offer` | session | - | 410 stub |
| POST | `/orders` | contract | `billing.checkout` | session | - |  |
| GET | `/orders/:id` | contract | `billing.getOrder` | session | services/api/orders-repo.ts |  |
| POST | `/orders/:id/cancel` | contract | `billing.cancelOrder` | session | services/api/orders-repo.ts |  |
| GET | `/orders/:id/payment` | contract | `billing.getPaymentInstructions` | session | services/api/orders-repo.ts |  |
| POST | `/orders/:id/receipt` | contract | `billing.submitReceipt` | session | services/api/orders-repo.ts |  |
| POST | `/orders/:id/receipt-upload` | contract | `billing.requestReceiptUpload` | session | services/api/orders-repo.ts |  |
| POST | `/owner/activate` | v1 RPC | `become_owner` | session | - | 410 stub |
| GET | `/owner/listings` | v1 RPC | `get_my_listings` | session | - |  |
| POST | `/owner/listings` | v1 RPC | `owner_create_listing` | session | - | **live v1 write (SEC-01)** |
| DELETE | `/owner/listings/:id` | v1 RPC | `owner_delete_listing` | session | - | **live v1 write (SEC-01)** |
| GET | `/owner/listings/:id` | v1 RPC | `owner_get_listing` | session | - |  |
| PATCH | `/owner/listings/:id` | v1 RPC | `owner_update_listing` | session | - | **live v1 write (SEC-01)** |
| POST | `/owner/listings/:id/clear-deal` | v1 RPC | `owner_clear_deal` | session | - | 410 stub |
| POST | `/owner/listings/:id/media` | v1 RPC | `owner_add_listing_media` | session | - | 410 stub |
| GET | `/owner/listings/:id/media` | v1 RPC | `owner_list_listing_media` | session | - |  |
| PUT | `/owner/listings/:id/media/order` | v1 RPC | `owner_set_media_order` | session | - | **live v1 write (SEC-01)** |
| POST | `/owner/listings/:id/renew` | v1 RPC | `owner_renew_listing` | session | - | **live v1 write (SEC-01)** |
| POST | `/owner/listings/:id/submit` | v1 RPC | `owner_submit_listing` | session | - | **live v1 write (SEC-01)** |
| GET | `/owner/listings/:id/video` | v1 RPC | `owner_get_listing_video` | session | - |  |
| POST | `/owner/listings/:id/video/presign` | v1 RPC | `owner_request_video_upload` | session | - | 410 stub |
| DELETE | `/owner/media/:mediaId` | v1 RPC | `owner_delete_listing_media` | session | - | **live v1 write (SEC-01)** |
| PUT | `/owner/media/:mediaId/primary` | v1 RPC | `owner_set_primary_media` | session | - | **live v1 write (SEC-01)** |
| GET | `/owner/offers` | v1 RPC | `owner_list_offers` | session | - | 410 stub |
| DELETE | `/owner/video/:mediaId` | v1 RPC | `owner_delete_listing_video` | session | - | **live v1 write (SEC-01)** |
| GET | `/pricing` | contract | `billing.getPricing` | public | services/api/plan-repo.ts |  |
| GET | `/profile/avatar` | v1 RPC | `get_my_avatar_url` | session | - |  |
| PUT | `/profile/avatar` | v1 RPC | `update_my_avatar` | session | services/api/media-upload.ts |  |
| GET | `/profile/notification-prefs` | v1 RPC | `get_notification_prefs` | session | - |  |
| PUT | `/profile/notification-prefs` | v1 RPC | `update_notification_prefs` | session | - |  |
| GET | `/profiles/:id/badges` | contract | `identity.getProfileBadges` | public | - |  |
| POST | `/reports/listing` | v1 RPC | `report_listing` | session | services/report.ts |  |
| GET | `/requirements` | v1 RPC | `get_my_requirements` | session | - | 410 stub |
| POST | `/requirements/:id/cancel` | v1 RPC | `cancel_my_requirement` | session | - | 410 stub |
| GET | `/saved-searches` | direct | `The caller's saved searches` | session | services/api/saved-searches-repo.ts |  |
| POST | `/saved-searches` | direct | `Create a saved search` | session | services/api/saved-searches-repo.ts |  |
| PATCH | `/saved-searches/:id` | direct | `Replace a saved search's filters` | session | services/api/saved-searches-repo.ts |  |
| DELETE | `/saved-searches/:id` | direct | `Delete a saved search` | session | services/api/saved-searches-repo.ts |  |
| GET | `/search` | contract | `discovery.search` | public | services/api/search-repo.ts |  |
| GET | `/search/count` | contract | `discovery.countMatches` | public | services/api/search-repo.ts |  |
| GET | `/search/map` | contract | `discovery.searchMap` | public | services/api/search-repo.ts |  |
| GET | `/search/suggest` | contract | `discovery.suggest` | public | services/api/search-repo.ts |  |
| GET | `/showings` | v1 RPC | `get_my_appointments` | session | - | 410 stub |
| POST | `/showings/:id/cancel` | v1 RPC | `cancel_showing` | session | - | 410 stub |
| POST | `/showings/:id/confirm` | v1 RPC | `confirm_showing` | session | - | 410 stub |
| POST | `/users/:id/block` | contract | `engagement.blockUser` | session | services/api/conversations-repo.ts |  |
| DELETE | `/users/:id/block` | contract | `engagement.unblockUser` | session | services/api/conversations-repo.ts |  |
| GET | `/viewings/:id` | contract | `engagement.getViewing` | session | services/api/viewings-repo.ts |  |
| GET | `/viewings/:id/calendar` | contract | `engagement.getViewingCalendar` | session | services/api/viewings-repo.ts |  |
| POST | `/viewings/:id/cancel` | contract | `engagement.cancelViewing` | session | services/api/viewings-repo.ts |  |
| POST | `/viewings/:id/complete` | contract | `engagement.completeViewing` | session | services/api/viewings-repo.ts |  |
| POST | `/viewings/:id/confirm` | contract | `engagement.confirmViewing` | session | services/api/viewings-repo.ts |  |
| POST | `/viewings/:id/decline` | contract | `engagement.declineViewing` | session | services/api/viewings-repo.ts |  |
| POST | `/viewings/:id/no-show` | contract | `engagement.markViewingNoShow` | session | services/api/viewings-repo.ts |  |
| POST | `/viewings/:id/reschedule` | contract | `engagement.rescheduleViewing` | session | services/api/viewings-repo.ts |  |
