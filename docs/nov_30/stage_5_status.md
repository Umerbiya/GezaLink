# Stage 5 status: engagement

Updated as each phase lands. Plan: `implementation_plan/stage-5-engagement.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

## S5.1 Messaging core

**Built on the S2.5 baseline plus S3.1 to S4.7, not on production.** Nothing here touches production. The migration `20261206100000_v2_messaging` applies cleanly on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 13 migrations). The flags `v2_messaging` and `v2_phone_reveal` stay off: they gate the screens (S5.6), not the API.

### Shipped

| Layer | What |
|---|---|
| DB migration | Enums `ConversationStatus`, `MessageKind`, `MessageReportStatus`. Tables `conversations` (UNIQUE listing + seeker), `messages` (`seq` order, `client_id` idempotency, a CHECK on the shape of each kind), `conversation_participants`, `user_blocks`, `message_hides`, `message_reports`. Row security: a participant reads, nobody writes (`authenticated` has no write grant). Guard entity `conversation` (six edges, `enforce`). The SQL doors, the reads that cross `profiles`, the moderator's functions, the push claim, the digest candidates, the retention functions, the notify triggers and a trigger on `listings` and one on `profiles`. |
| Contracts | `packages/core-sdk/src/contracts/engagement.ts`: 17 endpoints (`POST /conversations`, `GET /conversations?box=`, `GET /conversations/:id`, `GET /conversations/:id/messages?before=`, `POST /conversations/:id/messages`, `POST /conversations/:id/read`, `/archive`, `/mute`, `/attachment-upload`, `PATCH` and `DELETE /messages/:id`, `POST /messages/:id/hide` and `/report`, `POST` and `DELETE /users/:id/block`, `GET /me/blocks`, `GET /me/inbox/unread`). `pnpm generate:api` regenerated the client and `openapi.json`. |
| Service | `packages/api/src/modules/engagement/`: `conversations.ts`, `moderation.ts`, `rules.ts`, `actions.ts` (the moderator's three Server Actions; `./modules/engagement/actions` is in `package.json`), `transitions.ts` (documents that the status has no TypeScript writer). |
| Shared rules | `@Gezalink/core-sdk/messaging` (limits, `detectSafetyHint`), copied to `packages/api-client/src/shared/message-safety.ts`, held equal by `__fixtures__/message-safety.json` (both suites run it). |
| apps/api | The 17 handlers in `routes/v1/contracts.ts`; error statuses (404, 409, 429) in `errors.ts`; `realtime/authorize.ts` (conversation and inbox topics), `realtime/presence.ts` and its use in `routes/v1/events.ts`; the `message.push` job; `message-digest` cron (lock 2021); `?kinds=` on the drain route. |
| apps/scheduler | `* * * * *` drains `message.push`; `17 * * * *` runs `message-digest`. |
| packages/api | `cron/message-digest.ts`; `PushCategory` gains `messages`. |
| Copy | `marketplace-app/src/lib/chat-errors.ts` + `chat-messages.ts` (en, am) and the portal's `inbox.errors.*` (`apps/portal/lib/chat-errors.ts`), both held to the contracts' error lists by a test. The 28 Amharic strings are in `amharic_review.md`. |
| Docs | `CLAUDE.md`, `docs/architecture/marketplace.md` (§2, §3.4, §8, §9, §10), `docs/architecture/permission-matrix.md` (the row and note 11), the module README. |

### Skipped layers

- **Portal web, portal admin, `marketplace-app` screens.** The plan lists none for S5.1 (the inbox UX is S5.6). The moderator's reports queue screen reads `listReportedConversationsAction` and friends and is built with the Stage 6 admin console; the service, the SQL and the audit are here and tested.
- **Mobile transport.** The app gets the endpoints through `@Gezalink/api-client` (regenerated); no screen calls them yet.

### Deviations from the plan and the spec

1. **One matrix key added, `conversation.read`.** The spec has no key for reading your own threads and a suspended user must keep that read. Every other write on a thread asks `message.send` (`own`, the two people as `participantIds`); `docs/architecture/permission-matrix.md` note 11. 57 keys now.
2. **Admin needs an open report too.** The matrix cell says Admin ✓ for `conversation.read_reported`; the SQL function refuses both Admin and a moderator without an open report. Stricter than the spec, never wider.
3. **The third rate limit.** The spec's "30 messages / min, 10 new conversations / hour, 50 / day" leaves the third unit open. It is read as 50 new conversations a day (50 messages a day would end any real chat). One constant, `MESSAGE_LIMITS.newConversationsPerDay`.
4. **`attachment_keys text[]`, not `attachment_key`.** The spec allows up to 5 images per message, so the column is an array (CHECK: at most 5, every key under `messages/<conversation>/`).
5. **`seq` on `messages`.** A bigint identity gives a thread a total order and the read pointer something to compare; the API exposes it as a number. `last_read_message_id` is still the pointer, as the spec says.
6. **Extra tables.** `message_hides` (the spec's "hidden for yourself") and `message_reports` (the spec says a report "adds the thread to the moderation queue", with no table). The report copies the body and the image keys, so a delete after the report does not erase the evidence; deleting a reported message keeps its images in the bucket.
7. **`closed` has a reason and a system line.** `conversations.closed_reason` is the listing's status (or `blocked`); a thread writes a `system` message with code `listing_unavailable` (and `listing_available` when the listing returns). The line is a code plus variables; each client renders it in the reader's language (the spec says "bilingual templates"; the strings join the S5.6 screens). A block writes no line: the other side must not learn of it.
8. **Block hides the thread from the blocker only in the inbox read**, not in row security: the blocker may still open it from a link and the blocked person still reads it, closed ("You can't reply to this conversation").
9. **The push is an outbox job drained every minute**, not a direct send in the request. The drain waits up to a minute, which is the first grace period (a recipient who opens the thread has read it); presence is the in-memory map of the replica that serves the SSE connection, as the spec accepts. The debounce is an atomic update of `conversation_participants.last_push_at`, not a Redis key, so two replicas and a retried job cannot both send, and a muted thread never claims. No in-app (bell) row is written for a message: the inbox and its badge are that surface.
10. **Digest = `message-digest` cron under lock 2021**, hourly (the spec says after 12 h unread; hourly is the granularity). It honours `notification_prefs.messages = false` only: the preference center is S5.5. The cron also purges a deleted account's messages after 90 days (decision Q8), images first.
11. **Retention** is a trigger on `profiles` (soft-delete at once, body gone, keys kept for the purge) plus the purge in the digest cron, not a separate job.
12. **`authenticated` cannot read `listings` or `profiles`**, so `_listing_lister` and `_chat_counterpart` hand over the one fact each flow needs. The counterpart carries the trust and status badges (the same derivations as the `profile_badges` view, without its visibility filter: the two people of a thread already know each other). The "Responds quickly" badge reads the S3.4 cache; S5.4 recomputes it.
13. **Quick replies, starter prompts, day separators, the unread header badge, search** are S5.6 UI. The server side is there: search is the `q` of `GET /conversations` (listing title or the other person's name), the unread badge is `GET /me/inbox/unread`.
14. **`rate_limited` is no longer a dead key.** The error-contract test pinned it as a client key no function raises; the message limiter raises it from TypeScript now.
15. **Seekers cannot select `listings`.** `openConversation` returns an existing thread whatever the listing's state, and `listing_not_found` for a listing the caller cannot see.

### Tests

- `packages/api/src/modules/engagement/__tests__/`: `conversations.db.test.ts` (44 tests: non-participant denied as the service and as row security, staff cannot chat, open idempotent and refusals, send / read pointer / unread / header, `client_id` retry, text cleaning and the hint, the 31st message and the 11th and 51st thread, edit and delete windows and hide, images (private prefix, key checks, a DB-level refusal), block (both ways, the inbox, every thread of the pair), a closed listing and its return, archive / mute / search / paging, a suspended account, report and the moderator's window (audited, shut on resolve, evidence survives a delete), the push claim and the push job row, the digest candidates, retention and the purge, the triggers exist, the guard graph with `assertTransitionGuarded`), `digest.db.test.ts` (8), `rules.test.ts` (20).
- `apps/api`: `engagement-contracts.test.ts` (41: the guest 401 on every endpoint, 422 on malformed input, and over HTTP with a database: the two-person flow, 404 for a stranger and staff, 409 closed and blocked, an image through the stubbed bucket, a report), `message-push.test.ts` (12), `realtime-authorize.test.ts` (+5), `jobs-drain.test.ts` (the kinds filter), `route-surface.test.ts` (10 crons, lock 2021), `error-contract.test.ts` (90 client codes).
- `packages/core-sdk` and `packages/api-client`: the safety hint against one fixture, in both. `marketplace-app` `chat-errors.test.ts` (30), `apps/portal` `chat-errors.test.ts` (4), `apps/scheduler` `schedule.test.ts` (+1).

### Open

- No Redis integration test of the limiter (the arithmetic is `redis.ts`'s own and is tested there); the service tests inject a counting limiter. No real R2 (presign and delete are stubs, as in S3.4 and S4.7).
- Nothing was run against a browser or a device: there is no screen yet.
- The Amharic strings are drafts (`amharic_review.md`).
- The `message.push` and `message-digest` paths were exercised with fakes for the Expo and email providers.
- `stage_5` exit gate items (two devices, real-time between web and mobile, digests delivered) need S5.2 to S5.6 and a staging environment.
- Next: **S5.2 Offers**, done below.

### Scratch databases (port 55432, `gezalink:devpassword`)

`gezalink_s51_dev` (the S4.7 dev database plus the S5.1 migration, applied by hand), `gezalink_s51_fresh` (`roles.sql` + `migrate deploy`, 13 migrations). Run the database tests with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s51_fresh`.

## S5.2 Offers

**Built on the S5.1 messaging core and the S3.1 listing doors, not on production.** The migration `20261207100000_v2_offers` applies on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 14 migrations) and on the S5.1 dev database. The flag `v2_offers` stays off in production: it gates the screens (the web pages answer 404, the web composer and the mobile entries are hidden), never the API. Decisions Q6 and Q7 are still open in `decisions.md`, so their defaults are built: one open offer per seeker per listing and any number across listings; rent and sale both carry offers, with the fields of each.

### Shipped

| Layer | What |
|---|---|
| DB migration | Enums `OfferStatus`, `OfferEventKind`; tables `offers` (one open offer per `(listing, seeker)` by a partial unique index, a CHECK that a rent offer has a move-in date and a lease term and a sale offer neither) and `offer_events`; the foreign key `messages.ref_offer_id -> offers`; guard entity `offer` (ten edges, `enforce`). Row security: a participant reads, nobody writes (`authenticated` has no write grant). The doors `_submit_offer`, `_counter_offer`, `_accept_offer`, `_decline_offer`, `_withdraw_offer`, `_rescind_offer`; `_offer_log` (the event and the card, in one place); `_offer_set_status` (the only writer of the status); the trigger `fn_offers_follow_listing`; the reads `_my_offers`, `_my_offer`, `_my_offers_by_ids` (they cross `listings` and `profiles`); the cron's `_expire_offers`. `system_configuration` gains `offer_response_hours` (72) and `offer_counter_cap` now defaults to 3; `_cfg` knows both. |
| Contracts | `engagement.{submitOffer, listOffers, getOffer, counterOffer, acceptOffer, declineOffer, withdrawOffer, rescindOffer}` (`POST /listings/:id/offers`, `GET /me/offers`, `GET /offers/:id`, `POST /offers/:id/{counter,accept,decline,retract,rescind}`), and `messageView.offer` (the live offer behind a card). `pnpm generate:api` regenerated the client, the contracts and `openapi.json`. |
| Shared rules | `@Gezalink/core-sdk/offers` (the band, the draft validation, the limits), copied to `packages/api-client/src/shared/offers.ts` and held equal by `__fixtures__/offers.json` (both suites run it). |
| Service | `modules/engagement/offers.ts` (the eight functions, the live card loader), `rules.ts` (`offerActionsFor`), `transitions.ts` (the offer graph), `plumbing.ts` (`door()` and the injectable dependencies, moved out of `conversations.ts`), the portal's Server Actions in `actions.ts`. |
| Cron | `cron/offer-expiry.ts`, lock 2022, every 15 minutes (`apps/scheduler`); it rewrites the retired v1 job (2011). |
| apps/api | The eight handlers; statuses for the new codes (409 for `offer_not_open`, `offer_not_your_turn`, `offer_already_open`, `offer_counter_cap_reached`, `listing_under_offer`); `message.push` now handles an offer card and a system sender (`offerPushBody`, en and am). |
| Portal | `components/offers/{offer-card,offer-composer,offers-view}.tsx`, the pages `/offers` and `/offers/received` in the member area, "Make an offer" on the listing page, the account nav entries, `lib/offers.ts` (error copy and formatting), `offers.*` in both message files. The settings form gains the two knobs. |
| Mobile | `src/services/api/offers-repo.ts` (contracts), `src/components/offers/*` (card, composer sheet, day calendar), `src/app/offers/index.tsx` (Made / Received tabs with a status filter, received offers grouped by listing) and `[id].tsx` (the card and its history), the "Make an offer" action on the listing screen, the account entry, `src/i18n/offer-messages.ts`, `src/lib/{offers,offer-errors}.ts`. The v1 offers repository, types, status helpers, screens and sheet are deleted. |
| Docs | `CLAUDE.md`, `docs/architecture/marketplace.md` (§2, §3.4, §8, the cron list), `docs/architecture/permission-matrix.md` (note 12), the module README, `amharic_review.md`. |

### Skipped layers

- **Portal admin.** Staff read no offer (the matrix gives them no cell, and row security hides it); a moderator sees a reported thread only. Nothing to build.
- **The inbox screens** (S5.6). The card component and the live-offer payload are in place for the thread; S5.6 puts them there.

### Deviations from the plan and the spec

1. **A seeker answering a counter asks `offer.counter`.** The matrix has `offer.accept` and `offer.decline` for the lister only, yet spec §2's own table lets the seeker accept or decline a counter. No key was added: the service asks `offer.counter` (the seeker side) for that act, and `offer.accept` / `offer.decline` when the actor is the lister; whose turn it is lives in SQL (`offer_not_your_turn`). `permission-matrix.md` note 12.
2. **Reads ask `conversation.read`.** "My offers", one offer and a card in a thread are reads of a participant's own thread, so they reuse the S5.1 read key (a suspended user keeps it; staff get `offer_not_found` from row security, never `forbidden`).
3. **Accept moves the listing in SQL, not through `markUnderOffer`.** The plan has `acceptOffer` call `listings.transitions.markUnderOffer`, but `markUnderOffer` goes through `_move_listing`, the lister's door, and the seeker may accept the lister's counter. `_accept_offer` moves the listing with `_transition_listing` (the guard still checks the edge), inside the same transaction as the offer and the rivals. `markUnderOffer` stays for a system caller; its comment says so.
4. **Rescind is a trigger, not a second statement.** The plan says "rescind through `reopenListing`". `reopenListing` still is the lister's door, but the offer follows the listing in `fn_offers_follow_listing`, so reopening from the dashboard rescinds the accepted offer too, with no way to forget it. The seeker's backing out is `_rescind_offer`, which moves the listing and lets the same trigger finish.
5. **A closing listing declines its open offers** (rented, sold, expired, removed, archived), with the reason `listing_unavailable` and a card. The spec leaves that case open; an offer that waits on a listing that is gone would only expire later. A paused listing keeps its offers (it may resume).
6. **The counter cap is per side.** The spec says "3 each way" and the table has one `counter_count`; the column counts both sides together and the cap is read from `offer_events` per actor. `offer_counter_cap` was 10 in the column default; it is 3 now, and **a saved configuration row keeps its value** (production may still hold 10 until an admin saves the form).
7. **`last_actor_id` and `asking_price` on `offers`**: who moves next is `last_actor_id <> me`, and the card keeps the price the offer was made against after the lister edits the price. `decline_reason` carries the lister's words, or `another_offer_accepted` / `listing_unavailable` for a system decline.
8. **The offer paths avoid the v1 stubs.** `POST /offers`, `GET /offers` and `POST /offers/:id/withdraw` are the v1 RPC stubs (they answer 410 until S7.3), so submit is `POST /listings/:id/offers`, the lists are `GET /me/offers`, and the seeker's take-back is `POST /offers/:id/retract`. When S7.3 deletes the stubs these can move to the plainer names with the generated client.
9. **No separate "offer accepted" system line.** The spec §1 lists it among the system messages; the accepted card says the same thing, so no extra `system_code` joins the vocabulary each client must render.
10. **A new offer opens the thread** with the same limits as "message the lister" (10 new threads an hour, 50 a day); a seeker who already has a thread is not counted.
11. **The v1 offer vocabulary left the portal's message files.** The old `offers` namespace (the v1 negotiation screens, unused since Stage 1) was replaced by the v2 one; the `am-parity` allowlist still names a key of it, which is harmless.
12. **The v1 offer RPCs were NOT removed** (see Open).
13. **Mobile offer screens are a new design, not a port**: the v1 screens carried occupants, pets and an advisor card, all gone with the brokerage workflow.

### Tests

- `packages/api/src/modules/engagement/__tests__/offers.db.test.ts` (52 tests, as the real roles): a rent and a sale offer and their fields; the band at both ends and just outside; the refusals (own listing, staff, unverified phone, blocked pair, unknown listing, a paused listing, `under_offer`); one open offer per pair and any number across listings; counter (turns, the cap per side and as a setting, the band, a stranger gets `offer_not_found`, a paused listing); **accept is atomic** (a trigger that fails while the system declines a rival leaves the offer pending, the listing active and every rival open) and declines every rival with its card; the seeker accepts a counter; `under_offer` blocks a new offer but not chat; decline, withdraw and the cron (a fresh offer is not expired, a counter restarts the clock, a system card pushes both sides); rescind through `reopenListing`, through the dashboard door and through the seeker; a rented listing keeps its accepted offer, a closing listing declines the open ones; the lists, the history, row security; the guard graph (ten edges with `assertTransitionGuarded`, terminal states, a bare write refused) and the partial unique index.
- `packages/core-sdk` `offers.test.ts` (33) and the parity cases in `packages/api-client` `shared.test.ts` (one fixture, both suites); `apps/portal` `lib/offers.test.ts`; `marketplace-app` `offers.test.ts` and `offer-errors.test.ts`; `apps/api` `route-surface.test.ts` (eleven crons, lock 2022) and `error-contract.test.ts` (79 client codes; the v1 offer keys left with the v1 map).

### Open

- **Remove the v1 offer RPCs** (the stubs for `submit_offer`, `get_my_offers`, `respond_offer`, `withdraw_offer`, `get_offer_thread`, `get_offer_contact`, the fall-through, the draft confirmation, `get_public_offer_counts` and the owner list): not done. The rule is that a shipped build's endpoints go only after `min_supported_version` is above that build for 14 days. `infra/scripts/v1-endpoint-usage.sh --route-like offer` needs the production API log, which this session cannot read (it printed "no events" here); the decision is the owner's, with that output. S7.3 is the phase that deletes the stubs in any case.
- No browser or device was run; the web and mobile screens are type-checked, linted and unit-tested only. The device pass needs two accounts and a listing.
- Redis was never in the loop (the thread limiter is injected, as in S5.1); the push for an offer card was exercised through the existing job with fakes.
- The Amharic strings are drafts (`amharic_review.md`).
- The inbox thread (S5.6) renders `messageView.offer` with `OfferCard`; both apps' card components are ready for it.
- Production's `offer_counter_cap` may still be 10 (a saved row keeps its value): set it to 3 in System Config when the flag goes on.

### Scratch databases (port 55432, `gezalink:devpassword`)

`gezalink_s52_dev` (the S5.1 dev database plus the S5.2 migration, applied by hand), `gezalink_s52_fresh` (`roles.sql` + `migrate deploy`). Run the database tests with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s52_fresh`.

## S5.3 Viewings

**Built on the S5.1 messaging core, the S5.2 card pattern and the S3.1 listing doors, not on production.** The migration `20261208100000_v2_viewings` applies on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 15 migrations). The flag `v2_viewings` stays off in production: it gates the screens (the web pages answer 404, the request dialog and the mobile entries are hidden), never the API.

### Shipped

| Layer | What |
|---|---|
| DB migration | Enums `ViewingStatus`, `ViewingEventKind`; tables `viewings` (`proposed_slots tstzrange[]` with a CHECK on the shape of the set, `proposed_by`, `confirmed_slot`, the lister's `meeting_note`, the reminder columns; one open viewing per seeker per listing by a partial unique index) and `viewing_events`; the foreign key `messages.ref_viewing_id -> viewings`; guard entity `viewing` (thirteen edges, `enforce`). Row security: a participant reads, nobody writes; `meeting_note` is not in the column grant. The doors `_request_viewing`, `_confirm_viewing`, `_decline_viewing`, `_reschedule_viewing`, `_cancel_viewing`, `_finish_viewing`; `_viewing_log` (the event and the card, in one place); `_viewing_set_status` (the only writer of the status); `_viewing_build_slots` (the slot rules); the trigger `fn_viewings_follow_listing`; the reads `_viewing_rows`, `_my_viewings`, `_my_viewing`, `_my_viewings_by_ids` (they cross `listings` and `profiles` and hold the location gate); the cron's `_viewing_tick` and `_viewing_notify`. |
| Contracts | `engagement.{requestViewing, listViewings, getViewing, confirmViewing, declineViewing, rescheduleViewing, cancelViewing, completeViewing, markViewingNoShow, getViewingCalendar}` (`POST /listings/:id/viewings`, `GET /me/viewings`, `GET /viewings/:id`, `POST /viewings/:id/{confirm,decline,reschedule,cancel,complete,no-show}`, `GET /viewings/:id/calendar`) and `messageView.viewing` (the live viewing behind a card). `pnpm generate:api` regenerated the client, the contracts and `openapi.json`. |
| Shared rules | `@Gezalink/core-sdk/viewings` (the limits, `validateViewingSlots`, `slotFromStart`, `buildViewingIcs`), copied to `packages/api-client/src/shared/viewings.ts` and held equal by `__fixtures__/viewings.json` (both suites run it, the calendar file byte for byte). |
| Service | `modules/engagement/viewings.ts` (the ten functions, the live card loader), `rules.ts` (`viewingActionsFor`, `formatViewingWhen`), `transitions.ts` (the viewing graph), the portal's Server Actions in `actions.ts`. |
| Cron | `cron/viewing-reminder.ts`, lock 2023, every five minutes (`apps/scheduler`, `4-59/5`); it replaces the retired v1 job (2010). |
| Notifications | `viewing.reminder_24h`, `viewing.reminder_1h`, `viewing.outcome_due` in the template registry (en and am); `notification.send` files them under the push category `viewings` (a new key beside `showings`, which stays for the old switch). The card's push body (`viewingPushBody`) joins the offer's in `message-push`. |
| apps/api | The ten handlers; statuses for the new codes (404 `viewing_not_found`; 409 `viewing_not_open`, `viewing_not_your_turn`, `viewing_already_open`, `viewing_slot_passed`, `viewing_not_over`, `viewing_not_confirmed`; the rest 422). |
| Portal | `components/viewings/{slot-picker,viewing-composer,viewing-card,viewings-view}.tsx`, the pages `/viewings`, `/viewings/received` (the lister's calendar list, grouped by day) and `/viewings/[id]` in the member area, "Request a viewing" and the seeker's own card on the listing page, the download route `/api/viewings/[id]/calendar`, `lib/viewings.ts`, `viewings.*` in both message files, the account nav and cards. `/appointments` redirects to `/viewings`; the old notification link maps to it. |
| Mobile | `src/services/api/viewings-repo.ts` (contracts), `src/components/viewings/*` (slot picker over the month calendar and a row of half-hour chips, the card, the request sheet), `src/app/viewings/index.tsx` (My viewings / Viewing requests, a status filter, the open list grouped by day) and `[id].tsx` (the card and its history), "Request a viewing" on the listing screen, the account entry, deep links, `src/i18n/viewing-messages.ts`, `src/lib/{viewings,viewing-errors}.ts`. |
| Docs | `CLAUDE.md`, `docs/architecture/marketplace.md` (§3.4, §8, the cron list), `docs/architecture/permission-matrix.md` (note 13), the module README, `marketplace-app/CLAUDE.md`, `amharic_review.md`. |

### Skipped layers

- **Portal admin.** Staff read no viewing (the matrix gives them no cell and row security hides it); nothing to build.
- **The inbox screens** (S5.6). The card components and the live-viewing payload are in place for the thread; S5.6 puts them there.

### Deviations from the plan and the spec

1. **Eight statuses, not six.** The spec's table has requested, confirmed, declined, cancelled, completed, no_show and says a reschedule "becomes a new proposal from the lister that the seeker confirms": that is the status `rescheduled` (also reachable from `confirmed`, which clears the confirmed time). `expired` is added for the system: a request or reschedule whose every time has started cannot be confirmed any more, and a confirmed viewing with no recorded outcome seven days after its slot would otherwise block the seeker's next request forever (one open viewing per listing). Thirteen edges.
2. **No new matrix key**, three readings recorded in `permission-matrix.md` note 13: the seeker confirming the lister's new times asks `viewing.request`; the lister cancelling asks `viewing.decline`; recording the outcome asks `viewing.confirm`. Whose turn it is lives in SQL.
3. **The exact location is gated in the viewing read, not in the listing-detail read.** The plan says "detail read checks for a confirmed viewing". The listing page is rendered once and cached for guests (reading the visitor's viewings there would make it per-request, as the offers flag already showed), and `getListingDetail` is a public read. So `getListingDetail` is unchanged (still the obfuscated pin), and the exact pin and the lister's note come from `_viewing_rows` only while the viewing is `confirmed` or `completed`. On the listing page the signed-in seeker's own viewing card (a client fetch, like the flag) shows them. A completed viewing keeps the pin; a cancelled one, a no-show and an expired one do not.
4. **The slot rules.** One to three times, each 15 minutes to 3 hours (the spec says only a range), none overlapping, 2 hours to 30 days ahead from the moment of the request (spec). The pickers offer 30-minute slots from 07:00 to 20:30 in Addis Ababa time; the server accepts any shape inside the rules. All times in notices and cards are Addis Ababa time (UTC+3, no daylight saving), a fixed offset.
5. **Outcome prompt = a notice and a card with buttons, not a system line in the thread.** The spec says "prompted in chat". The thread would show the prompt to the visitor as well, and each client would need another `system_code` to render, so the lister gets `viewing.outcome_due` (push and in-app) and the live card shows Complete and No-show as soon as the slot ends.
6. **Reminders ride the general outbox drain** (every five minutes), not a drain of their own: a T-1h reminder can be up to five minutes late, which the hour absorbs. The T-24h reminder is sent only to a viewing confirmed more than 24 hours ahead (one confirmed the evening before gets only the T-1h one).
7. **`.ics` as a contract returning text, plus a download route.** A contract-first endpoint answers JSON, so `GET /v1/viewings/:id/calendar` returns `{ filename, content_type, ics }`; the portal serves the same text as a download at `/api/viewings/:id/calendar` (the signed-in session decides who is asking). Only a `confirmed` viewing has one (`viewing_not_confirmed`).
8. **The table checks one direction of the confirmed time**: a confirmed, completed or no-show status needs a `confirmed_slot`. The other direction (a request has none) is held by the doors, because a confirmation sets the time first and the status after, and a reschedule the other way round.
9. **A listing that closes cancels its open viewings** (rented, sold, expired, removed, archived), reason `listing_unavailable`, a card from the system; a paused listing keeps them but they cannot be confirmed or rescheduled. The spec leaves the case open.
10. **Viewings are open on `active` and `under_offer` listings** (both are discoverable and on the marketplace, decision D12); offers are `active` only.
11. **The v1 showing RPC stubs stay**, and so does the unused `showings-repo.ts` in the app: `registry.test.ts` ties the stub routes to a caller until S7.3 deletes both. The v2 paths avoid `/showings`.
12. **A bug of S5.2 found on the way and fixed:** `GET /offers/:id` returned the bare offer where its contract's output is `{ offer }`, so the response check in `routes/v1/contracts.ts` would have refused it (the type-check caught it; no HTTP test read that endpoint). The handler wraps it now.
13. **The legacy sweep pin file** shrank by the S5.2 and S5.3 removals (`--update`; no new hit was pinned).
14. **Per-person overlaps are not checked**: a lister may confirm two viewings at the same time, and a seeker may hold two at once on different listings. The spec does not ask for it; an open house is a real case.

### Tests

- `packages/api/src/modules/engagement/__tests__/viewings.db.test.ts` (51 tests, as the real roles): a request (the times sorted, the card in the thread, the buttons per reader); the slot rules at both ends and just outside (count, 14 and 15 minutes, 3 hours and a minute, overlap and back to back, 1.9 hours ahead, 30 days and a second); the refusals (own listing, staff, unverified phone, blocked, unknown and paused listing, one open viewing, the new-thread limit, an under_offer listing is allowed); confirm (the side that did not propose, a slot not offered, a slot that has passed, a note only from the lister, a stranger and staff get `viewing_not_found`, a blocked pair cannot confirm but may cancel); **the location gate** (absent in the view and in the raw SQL read before confirmation, present after, absent again after a reschedule or a cancel, kept after completion, hidden after a no-show, the column not selectable); decline, reschedule and the seeker's confirmation of it, a second reschedule, cancel by either side; the outcome only after the slot and only by the lister; a closing listing and a paused one; the lists, the filters and the order; the `.ics` (the slot, the pin, the note, either side, not for a request or a cancelled viewing); the cron (T-24h once, T-1h once, none for a viewing confirmed less than a day ahead or cancelled or rescheduled, re-armed by a new confirmation, the outcome prompt to the lister only, expiry and its card, a viewing a day after its slot not yet expired); no write grant; the guard graph with `assertTransitionGuarded` (thirteen edges, terminal states, a bare write refused), the partial unique index and the CHECKs.
- `packages/core-sdk` `viewings.test.ts` (26) and the parity cases in `packages/api-client` `shared.test.ts` (one fixture, both suites; the calendar file byte for byte); `modules/notifications` `viewing-templates.test.ts` (the three keys against the SQL, the copy rules in both languages, the time in Addis); `apps/portal` `lib/viewings.test.ts` (13); `marketplace-app` `viewings.test.ts` and `viewing-errors.test.ts`; `apps/api` `engagement-contracts.test.ts` (the ten endpoints, the guest 401 and the 422 on every one, and over HTTP with a database: request, list, confirm, the pin and the calendar appearing only then, a stranger and staff getting 404, a cancel, and the cards in the thread), `route-surface.test.ts` (twelve crons, lock 2023), `error-contract.test.ts` (92 client codes) and `apps/scheduler` `schedule.test.ts`.

### Open

- **The v1 showing RPCs and `showings-repo.ts`** go with S7.3 (see deviation 11).
- **Mobile "Add to calendar"** shares the `.ics` file on iOS (the share sheet offers Calendar) and the details as text on Android: the app carries no native calendar module and none was added without a device to try it on. A calendar permission flow (`expo-calendar`) is a native build and a device pass.
- **No browser or device was run.** The web and mobile screens are type-checked, linted and unit-tested only; the slot picker, the request sheet and the share sheet need two accounts and a listing. The Amharic strings and notice copy are drafts (`amharic_review.md`).
- **The request dialog on the listing page asks the flag and the visitor's own viewings from the client**, so a guest sees the button after hydration; the cost is two small requests on a signed-in page view.
- The reminders and the push for a card were exercised with the real SQL and the existing job code with fakes for Expo; no real push was sent.
- The inbox (S5.6) is where a card appears in a thread; the card components are ready.

### Scratch databases (port 55432, `gezalink:devpassword`)

`gezalink_s53_fresh` (`roles.sql` + `migrate deploy`, 15 migrations). Run the database tests with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s53_fresh`.

## S5.4 Contact reveal and lister analytics

**Built on the S5.1 to S5.3 doors, the S4.6 subscriptions and the S3.4 badge cache, not on production.** The migration `20261209100000_v2_contact_analytics` applies on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 16 migrations). The flag `v2_phone_reveal` stays off in production: it gates the screens (the contact panel on the listing page and the app's "Show phone" button), never the API.

### Shipped

| Layer | What |
|---|---|
| DB migration | `system_configuration.reveal_daily_limit` (1 to 1000, default 20, in `_cfg`); enums `ContactChannel`, `ListingEventKind`, `ListingEventSource`; tables `contact_reveals` (UPDATE refused by a trigger; no application role has a grant), `listing_events` (PARTITIONED BY MONTH on `at`, append only: UPDATE, DELETE and TRUNCATE are refused for every role; a default partition as the net; no foreign keys, on purpose) and `listing_daily_stats` (per listing, Addis Ababa day and source). Functions: `_reveal_phone` (the door), `_record_listing_events` (client intake, `anon` may call it), `_log_listing_event` plus four triggers (favorites, conversations, offers, viewings), `_ensure_listing_event_partitions`, `_stats_rollup`, `_has_analytics_plan`, `_my_listing_stats`, `_listing_analytics`, and `_refresh_profile_activity_stats` with its S5.1 seam filled. `mobile_listings` is replaced with `owner_phone` as a typed NULL. |
| Contracts | `engagement.{revealPhone, recordListingEvents, listMyListingStats, getListingAnalytics}` (`POST /listings/:id/reveal-phone`, `POST /listing-events`, `GET /me/listing-stats`, `GET /listings/:id/analytics`). `pnpm generate:api` regenerated the client, the contracts and `openapi.json`. |
| Shared rules | `@Gezalink/core-sdk/contact` (`phoneDigits`, `buildTelUrl`, `buildWhatsappUrl` with the English-and-Amharic prefill, `formatPhone`, `benchmarkVerdict`, `contactsOf`, ...), copied to `packages/api-client/src/shared/contact.ts` and held equal by `__fixtures__/contact.json` (both suites run it). |
| Service | `modules/engagement/contact.ts` (`revealPhone`), `analytics.ts` (`recordListingEvents`, `listMyListingStats`, `getListingAnalytics`), the portal's Server Actions in `actions.ts`, and `public/listing-events.ts` (the guest-capable beacon action, rate limited). |
| Cron | `cron/stats-rollup.ts`, lock 2024, hourly at minute 12 (`apps/scheduler`). `badge-refresh` (2015, daily) now measures "Responds quickly". |
| apps/api | The four handlers; statuses for the new codes (429 `reveal_limit_reached`; 403 `analytics_not_in_plan`; 409 `cannot_reveal_own_listing`, `lister_phone_unavailable`; `too_many_events` 422). |
| Portal | `ListingContact` rewritten around "Show phone" (guest: "Sign in to view phone"; an unverified phone is told to verify; the number with Call, WhatsApp, Copy, the reveals left and a safety line); `ImpressionMark` in every `PropertyCard` and `ListingViewBeacon` on the detail page (`lib/listing-events.ts`: queue, flush every five seconds or at 50, one impression per listing per page load, a boosted card's source remembered for the view); `/dashboard/analytics` (`components/analytics/analytics-view.tsx`: a counters table for every lister, and for the listing chosen the windows, the 30 or 90 day bars with an accessible table behind them, the source split, the benchmark, or the plan upsell); the account nav entry; `reveal_daily_limit` in the System Config form; `listingContact.*` and `analytics.*` in both message files. The listing page no longer receives `direct_phone`, `whatsapp_link`, `telegram_link` or `show_direct_contact`. |
| Mobile | `src/services/api/contact-repo.ts`, `src/lib/{contact,listing-events}.ts`, "Show phone" and the contact sheet on the listing screen (flag `v2_phone_reveal`; the v1 price threshold and the Telegram action are gone), impressions from `PropertyCard` (800 ms on screen) and a view when the listing screen opens, `ListingAnalyticsCard` on a lister's own listing screen, `src/i18n/contact-messages.ts`, five new codes in `chat-errors.ts`. |
| Docs | `CLAUDE.md`, `docs/architecture/marketplace.md` (§8, the cron list, the table row), `docs/architecture/permission-matrix.md` (note 14), the module README, `marketplace-app/CLAUDE.md`, `amharic_review.md`. |

### Skipped layers

- **Portal admin.** No staff screen reads analytics or reveals (the matrix lets Admin read `analytics.listing`, but the SQL reads only the lister's own listings; there is nothing to build until a staff view is asked for). The setting `reveal_daily_limit` is editable in System Config.
- **A reveal screen for staff or an export of reveals**: not in the plan, and the table is closed to every application role on purpose.

### Deviations from the plan and the spec

1. **Event capture is partly the client's, partly SQL.** The plan lists "impressions (batched from search responses), detail views, favorites, reveals, conversations, offers, viewings". Impressions and detail views are things only a client sees (the portal's listing page is cached, so a server read would miss most views), so the client reports them in batches; favorites, conversations, offers and viewings are written by triggers on their own tables, and reveals by `_reveal_phone`, in the transaction that causes them. A contract-first endpoint cannot be public unless it is a GET, so the app's `POST /listing-events` is for signed-in members only (a guest's impressions on the app are dropped client side); the portal's Server Action takes guests too.
2. **The reveal limit counts distinct listings in a sliding 24 hours**, not "20 reveals per user per day" (spec §4). Asking again for a number already shown is free, so Call then WhatsApp on one listing is one reveal, and a calendar-day reset would let a member spend 40 across midnight.
3. **A reveal is logged per channel** (`phone`, `whatsapp`), once per viewer, listing and channel per 24 hours. The spec's table has a `channel` column but no rule for it; the portal and the app log the WhatsApp tap as a second row, free of charge.
4. **"Basic counts for everyone" is counters over 7 days, 30 days and all time** (not a daily series). The spec says "per listing, by day"; the day series, the source split and the benchmark are the plan's `analytics = true` extras, as the plan file has it.
5. **A past-due subscription (its seven grace days) still has analytics**; a lapsed or cancelled one does not. The spec does not say; the listing slots survive the grace week, so the feature does too.
6. **The benchmark needs five similar listings** (same city, property type and purpose, live now) and shows the median of impressions, views, favorites and contacts; below five it says there are not enough instead of inventing numbers. "Contacts" (a phone reveal or a chat started) is the spec's "lead": the legacy sweep bans the word "inquiry" and the v1 meaning of "lead", so neither is used in code or copy.
7. **Views count once per person (or browser) per day, reveals once per person per day, impressions raw.** The client sends a random `session_id` (a tab's session on the web, the install's device id in the app) so a page opened five times is one view. `_stats_rollup` recomputes today and yesterday (or every day since its last run, at most 60) rather than keeping a watermark: events are append only, so the recompute is idempotent and a late batch of yesterday's is picked up.
8. **Copy on mobile is the share menu.** `expo-clipboard` is not in the app, and adding a native module needs a store build; the sheet's "Copy number" opens the share menu (Copy is in it). Web uses the clipboard.
9. **The old "Talk to GezaLink" managed-marketplace contact path is gone from the listing page** (`getContactChannels` stays for `/company/contact`), and with it the app's v1 `antiLeakageThresholdEtb` rule on the listing screen. A listing page with the flag off shows the price and no contact button; a lister's number was in the page before, for everyone.
10. **`mobile_listings.owner_phone` stays as a column, typed NULL** (as `deal_price` did), so an installed build that selects it does not break; it shows no number and has no phone button anyway.
11. **"Responds quickly" is measured in the daily `badge-refresh`** (2015, 04:00 UTC), not hourly: the median of thirty days barely moves in a day. A thread unanswered for longer than the threshold counts at the time it has waited; one still inside the threshold is not counted yet; one the seeker never wrote in is not a sample. The three S3.4 tests that seeded the measured columns directly now build real threads.
12. **Retention.** The log is never trimmed and nothing here drops an old partition: that is a deliberate, separate step (detach and drop a month once its days are rolled up), and it is listed under Open.
13. **The legacy sweep pin file** shrank by the removed managed-contact code (`--update`; no new hit was pinned).

### Tests

- `packages/api/src/modules/engagement/__tests__/contact.db.test.ts` (27 tests, as the real roles): the number, the log and the free repeat; the second channel; each refusal with its own code (the lister, staff, an unknown or paused listing, an unverified phone, a suspended member, a lister with no number, a block either way); the limit (distinct listings, a repeat is free, a 25-hour-old reveal does not count, the setting and its CHECK); the closed log (no grant, no UPDATE, DELETE or TRUNCATE for any role); the number in no `mobile_listings` row for `authenticated` or `anon`; capture (a member, a guest, the lister's own, a hidden listing, a forged source, a bad kind, 50 and 51, the triggers for favorites, conversations, offers and viewings, a failing write that does not block); the partitions; the rollup (raw impressions, one view per browser, one reveal per person, sources, idempotent, yesterday, the Addis Ababa day, a deleted listing); the reads (counters per window, strangers and staff refused, the trend only with the plan, a past-due plan, the benchmark from five peers and never the listing itself, a suspended lister keeps the read); "Responds quickly" (the badge, too few, slow, ignored, too young, too old, the cron).
- `packages/api/src/modules/identity/__tests__/cron.db.test.ts`: the three S3.4 tests on the thresholds now build threads.
- `packages/core-sdk` `contact.test.ts` (26) and the parity cases in `packages/api-client` `shared.test.ts` (one fixture, both suites); the portal's `components/analytics/render.test.ts` (both languages, every state, a missing key throws); `apps/api` `engagement-contracts.test.ts` (the four endpoints, the 422 cases, and over HTTP: the number from `revealPhone` only, counters out); the mobile `contact.test.ts` and `listing-events.test.ts`; `system-settings.test.ts`.
- Counts after this phase: `apps/api` error-contract 97 client codes, 13 cron jobs.

### Open

- **No browser or device was run.** The contact panel, the sheet, the beacons, the analytics page and the card are type-checked, linted and unit-tested only. The Amharic strings and the WhatsApp prefill are drafts (`amharic_review.md`).
- **Retention of `listing_events`** (deviation 12): a monthly job (or a runbook step) that detaches and drops partitions older than, say, 13 months once `listing_daily_stats` has them. The daily stats are kept.
- **The app sends events only when signed in**, so a guest's impressions in the app are not counted. A public, rate-limited intake for the app needs an exception to the "public means GET" rule of `defineEndpoint` (or a signed device token); not decided.
- **The impression is "a card stayed mounted for 800 ms"** in the app (the list draws only what is near the screen) and "half the card visible" on the web. A viewability-based count on the app is better and a small change per list.
- **The source of a view** is the one the card was shown under in the same tab or app run; a view from a shared link is `organic`.
- **Staff analytics and a reveal audit** (Admin's `analytics.listing` cell has nothing behind it yet).
- **`stage_5` gate items** for this phase: the flag `v2_phone_reveal` on in production, and the S5.6 CTAs ("Show phone" among them) on the listing detail.

### Scratch databases (port 55432, `gezalink:devpassword`)

`gezalink_s54_fresh` (`roles.sql` + `migrate deploy`, 16 migrations). Run the database tests with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s54_fresh`.
