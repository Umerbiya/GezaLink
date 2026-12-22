# Spec: engagement (messaging, offers, viewings, contact reveal, notifications)

Covers D11, D12, D13, R3, R10, Q6–Q8.

## 1. Messaging

### Model

```
conversations(id, listing_id, seeker_id, lister_id, status open|closed|blocked,
              last_message_at, created_at, UNIQUE (listing_id, seeker_id))
conversation_participants(conversation_id, profile_id, last_read_message_id,
                          muted bool, archived bool, PRIMARY KEY (conversation_id, profile_id))
messages(id, conversation_id, sender_id NULL (system), kind text|image|offer|viewing|system,
         body text NULL, attachment_key NULL, ref_offer_id NULL, ref_viewing_id NULL,
         created_at, edited_at NULL, deleted_at NULL)
user_blocks(blocker_id, blocked_id, created_at, PRIMARY KEY (blocker_id, blocked_id))
```

- **One thread per (listing, seeker).** "Message lister" opens the existing thread or creates a new one. The thread header always shows the listing card (photo, title, price, status), so both sides know which property they are discussing.
- Offers and viewings are **structured cards inside the thread** (`kind = offer|viewing`, linked by id). They are rendered from the live offer or viewing row, so a card always shows its current state and the action buttons that apply to the person looking at it.
- System messages (bilingual templates) cover: offer accepted, the listing was marked rented, the listing was paused or removed ("This listing is no longer available").
- Images are stored in the **private** bucket `messages/<conversation>/…` and presigned to the participants. Up to 5 per message, 10 MB each.
- Text: up to 2,000 chars, sanitized, links rendered but not previewed. A gentle *hint* is shown (not a block) when someone pastes a phone number or a payment request into chat: "For your safety, never pay before viewing the property."
- Edit within 5 min. Delete for everyone within 5 min, after which it can only be hidden for yourself.

### Professional UX requirements

- An **inbox** with tabs All / Buying & renting / My listings, an unread count, and search by listing title or person.
- Quick replies for listers (editable templates, en/am): "Yes, it's available", "When would you like to view?", "Please share your move-in date".
- Read receipts (`last_read_message_id`), message timestamps, day separators, a delivery state (sending, sent, failed with retry).
- An empty-state starter prompt for seekers: "Is this still available?", "Can I schedule a viewing?", "Is the price negotiable?"
- Sender identity on both sides: name, avatar, trust badges, "Responds quickly" (D17). Never the phone number unless it was revealed.

### Realtime

The existing SSE bus (`apps/api/src/realtime/bus.ts`, one `gezalink_realtime` channel) gets the topics `conversation:<id>` and `inbox:<profile_id>`. A trigger on `messages` insert sends a notify, and the client refetches. `authorizeTopics` is extended so a participant check guards `conversation:*`. Push notifications go out when the recipient has no open SSE connection for that conversation (presence kept in memory per replica, with a 30 s heartbeat), and are debounced to one push per conversation per 2 minutes.

### Safety (R10)

- Blocking stops new messages both ways and hides the thread from the blocker. The other side sees "You can't reply to this conversation". It also blocks offers and viewings between the pair.
- Rate limits (Redis): 30 messages / min / user, 10 *new conversations* / hour / user, 50 / day.
- A message can be reported, which adds the thread to the moderation queue. Moderators can read **only threads with an open report** (`conversation.read_reported`). Each read is audit-logged.
- Retention (Q8): kept while both accounts exist. When an account is deleted, its messages are soft-deleted, then hard-deleted after 90 days.

## 2. Offers (D11, D12, Q6, Q7)

```
offers(id, listing_id, conversation_id, seeker_id, lister_id, status,
       amount, currency 'ETB', purpose rent|sale,
       move_in_date NULL, lease_term_months NULL,   -- rent
       financing_note NULL,                            -- sale
       message NULL, counter_count int, expires_at, created_at, updated_at,
       UNIQUE (listing_id, seeker_id) WHERE status IN ('pending','countered'))
offer_events(id, offer_id, actor_id, event submitted|countered|accepted|declined|withdrawn|expired|rescinded,
             amount NULL, note NULL, at)
```

The status is changed only by `_transition_offer` (TS door + guard trigger, `enforce`).

| From | To | Actor | Rule |
|---|---|---|---|
| — | pending | seeker | listing `active` (not `under_offer`); phone or email verified; not blocked; one open offer per listing |
| pending | countered | lister | new amount; `counter_count < offer_counter_cap` (config, default 3 each way) |
| countered | countered | seeker | counter back (same cap) |
| pending, countered | accepted | the party *not* making the last move | listing → `under_offer`; every other open offer on the listing → `declined` (system, reason `another_offer_accepted`) |
| pending, countered | declined | lister (or seeker on a counter) | optional reason |
| pending, countered | withdrawn | seeker | |
| pending, countered | expired | cron `offer-expiry` | `offer_response_hours` (default 72) after the last move |
| accepted | rescinded | lister (`reopenListing`) or seeker withdraw-after-accept | listing → `active` |

- The amount is validated against `listing.price` within a sanity band (−50% … +20%). Outside it the result is the error `offer_amount_out_of_range`.
- A new offer while the listing is `under_offer` is blocked with the error `listing_under_offer`. The seeker can still chat ("join the waitlist" is a later roadmap item).
- Accepting an offer does **not** reveal anyone's phone number automatically. Both sides already have chat, and the phone reveal is still a separate step.
- The platform takes no part after acceptance. The lister marks Rented or Sold (`markClosed`), and the accepted offer stays as the record.

## 3. Viewings

```
viewings(id, listing_id, conversation_id, seeker_id, lister_id, status,
         proposed_slots tstzrange[] (1..3), confirmed_slot tstzrange NULL,
         meeting_note NULL, cancel_reason NULL, created_at, updated_at)
```

| From | To | Actor |
|---|---|---|
| — | requested | seeker (1–3 slots, ≥ 2 h in the future, ≤ 30 days ahead) |
| requested | confirmed | lister picks one slot (or proposes others → `rescheduled`, which becomes a new proposal from the lister that the seeker confirms) |
| requested | declined | lister |
| requested, confirmed | cancelled | either side (reason) |
| confirmed | completed / no_show | lister, after the slot ends (prompted in chat) |

- One open viewing per seeker per listing.
- Reminders: T-24h and T-1h by push and in-app (`viewing-reminder` cron, which replaces `showing-reminder`).
- The address detail rule: until a viewing is **confirmed**, the seeker sees the obfuscated map location. After confirmation, the exact pin and the lister's `meeting_note` are shown.
- An "Add to calendar" `.ics` download is available on web and mobile.
- This replaces `showing_requests`, `calendar_slots`, executor assignment and showing codes entirely.

## 4. Contact reveal (D13)

```
contact_reveals(id, listing_id, viewer_id, lister_id, channel phone|whatsapp, at)
```

- The "Show phone" button is shown only to signed-in users with a verified phone or a verified email (2026-12-20: the app accepts only Ethiopian numbers, so a seeker abroad could never reveal). Guests see "Sign in to view phone".
- Rate limit: 20 reveals per user per day (config). Hitting it gives the error `reveal_limit_reached`.
- After a reveal: "Call", "WhatsApp" (deep link with a bilingual prefill naming the listing) and "Copy" buttons.
- Every reveal is a **lead** in the lister's analytics. The lister sees counts, not who revealed (privacy), unless that person also started a chat.

## 5. Notifications

Kept from v1: `in_app_notifications`, `notification_logs`, `push_subscriptions`, `device_push_tokens`, the SMS providers (`sms.ts`), email (`email.ts`), the `notification-retry` cron and the SSE bell.

New in v2:
- `notification_templates(key, channel, locale, title, body, deep_link_pattern)`, seeded from code and editable by admin for wording only (variables are validated).
- **Preferences** per category × channel. Categories: `messages`, `offers`, `viewings`, `listing_status`, `billing`, `saved_search_alerts`, `marketing` (off by default). Billing and security emails cannot be switched off.
- Message notifications are batched: one push per conversation per 2 min. An email digest of unread messages after 12 h unread (cron `message-digest`).
- Copy guidelines (the "professional message" requirement):
  - Sentence case, no exclamation marks, no emoji, no all-caps.
  - Start with the fact and end with the action: "Your listing *2-bed apartment, Bole* is live." / "Payment for order GZ-7K3P9Q was confirmed. Your listing is now under review."
  - Always name the listing and give a deep link.
  - The Amharic versions are written by a native speaker (review sheet), not machine-translated.

## 6. Lister analytics (included in plans with `analytics = true`; basic counts for everyone)

Per listing, by day: impressions (search results), detail views, favorites, phone reveals, conversations started, offers received, viewings requested. Pro plans add a 30/90-day trend, a comparison with the median for similar listings, and a breakdown by source (organic, Premium, Featured). Data comes from `listing_daily_stats`, filled by the cron `stats-rollup` from an event table `listing_events` (append-only, partitioned by month).
