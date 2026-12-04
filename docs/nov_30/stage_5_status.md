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
- Next: **S5.2 Offers**. It posts `offer` cards into a thread (`messages.ref_offer_id`, no foreign key until `offers` exists) and asks `_pair_blocked`.

### Scratch databases (port 55432, `gezalink:devpassword`)

`gezalink_s51_dev` (the S4.7 dev database plus the S5.1 migration, applied by hand), `gezalink_s51_fresh` (`roles.sql` + `migrate deploy`, 13 migrations). Run the database tests with `DATABASE_URL=postgresql://gezalink:devpassword@localhost:55432/gezalink_s51_fresh`.
