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
