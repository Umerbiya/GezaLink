# Stage 5: engagement (chat, offers, viewings, contact reveal, notifications)

Goal: seekers and listers deal directly, inside a professional inbox. Release **R-D**.

Reference: `../spec/engagement.md` (section numbers below refer to it).

## S5.1 Messaging core (§1)

- Migration: `conversations`, `conversation_participants`, `messages`, `user_blocks`, plus the notify trigger on `messages` insert (topic `conversation:<id>`, `inbox:<recipient>`). RLS: participants only.
- `modules/engagement/conversations.ts`: `openConversation(listing)` (idempotent per listing and seeker), `sendMessage`, `editMessage`, `deleteMessage`, `markRead`, `archive`, `mute`, `block`/`unblock`, `reportMessage`.
- Redis rate limits (§1 Safety). Phone and payment hint detection (client and server).
- Image attachments: presigned PUT to `messages/`, presigned GET for participants only.
- `realtime/authorize.ts`: participant check for `conversation:*` and an own-id check for `inbox:*`.
- Push: presence-aware, debounced (§1 Realtime). Cron `message-digest` (email after 12 h unread).
- Contracts: `POST /v1/conversations`, `GET /v1/conversations?box=`, `GET /v1/conversations/:id/messages?before=`, `POST /v1/conversations/:id/messages`, `POST /v1/conversations/:id/read`, `POST /v1/users/:id/block`, and the rest.
- Tests: non-participant read denied (as RLS and as the service), a blocked pair cannot message, rate limits, a message to a removed listing is still readable but further sends are closed.

## S5.2 Offers (§2)

- Migration: v2 `offers`, `offer_events`, the partial unique for one open offer, transitions seeded (enforce).
- `modules/engagement/offers.ts`: `submitOffer`, `counterOffer`, `acceptOffer` (calls `listings.transitions.markUnderOffer` and declines rivals in the same transaction), `declineOffer`, `withdrawOffer`, `rescind` (through `reopenListing`). Every step posts an `offer` card message into the conversation.
- Cron `offer-expiry` (rewritten).
- UI: an offer composer (rent: amount, move-in date, lease months; sale: amount, financing note), an offer card with role-aware actions, and "My offers" (seeker) plus "Offers received" (lister, grouped by listing).
- Mobile compatibility: remove the v1 offer RPCs from http-map once `min_supported_version` covers the v2 offer UI (inventory §5).
- Tests: accept → listing `under_offer` and rivals declined atomically, counter cap, out-of-range amount, offers blocked on an `under_offer` listing, rescind → `active`.

## S5.3 Viewings (§3)

- Migration: `viewings`, transitions seeded.
- `modules/engagement/viewings.ts`: request (1–3 slots), confirm, decline, reschedule, cancel, complete, no_show. Each posts a viewing card into the conversation.
- Exact-location reveal after confirmation (detail read checks for a confirmed viewing).
- Cron `viewing-reminder` (replaces `showing-reminder`). `.ics` endpoint.
- UI: slot picker, viewing card, "My viewings" (`(member)/viewings`, replacing appointments) and the lister's calendar list.
- Tests: transitions, slot validation, exact-location visibility.

## S5.4 Contact reveal and lister analytics (§4, §6)

- Migration: `contact_reveals`, `listing_events` (partitioned by month), `listing_daily_stats`.
- `modules/engagement/contact.ts#revealPhone` (auth + phone verified + rate limit, logged).
- Event capture: impressions (batched from search responses), detail views, favorites, reveals, conversations, offers, viewings → `listing_events`. Cron `stats-rollup` (hourly) → `listing_daily_stats`.
- Dashboard analytics: per-listing counters for everyone, trends and benchmark for plans with `analytics = true`.
- `badge-refresh` now computes "Responds quickly" from conversation reply times.

## S5.5 Notifications rework (§5)

- Migration: `notification_templates`, `notification_preferences`.
- Template rendering in `modules/notifications` (variables validated against a per-key zod schema). Seed every template key used in Stages 3–5 in en and am, following the copy guidelines.
- Preference center (web and mobile): category × channel matrix. Billing and security rows are locked on.
- Remove the v1 `notify-offer.ts` / `notify-showing.ts`. Route every send through `notifications.send(key, recipient, vars)`.
- Copy review pass: every template is read by a native Amharic speaker (`../amharic_review.md`).

## S5.6 Inbox UX: web and mobile

- Web: `(member)/inbox` as a two-pane layout on desktop (thread list + conversation with a listing header) and a stacked layout on mobile widths. Unread badge in the header. Quick replies for listers. Starter prompts for seekers. Day separators. Failed-send retry.
- Mobile: an Inbox tab in `(tabs)`, a conversation screen with keyboard-safe composer, image picker and camera, push deep links to the exact thread, offline queue for outgoing messages.
- Listing detail: "Message", "Make an offer", "Request a viewing" and "Show phone" CTAs, gated for sign-in and phone verification, with clear prompts.

## Stage 5 exit gate

- [ ] Staging, two devices: chat in real time between web and mobile, offer → counter → accept → listing Under offer → mark Rented. A viewing is requested, confirmed, reminded and completed.
- [ ] Block, report and rate limits verified. A moderator can read only reported threads (audited).
- [ ] Push and email digests delivered. Preferences respected.
- [ ] v1 offer, showing, appointment and inquiry RPCs removed (after the compatibility window). The 410 stubs remain for one more release.
- [ ] Flags `v2_messaging`, `v2_offers`, `v2_viewings` and `v2_phone_reveal` on in production. `stage_5_status.md` written.
