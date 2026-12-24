/**
 * Engagement contracts — messaging between a seeker and a lister (S5.1, spec `engagement.md` §1, decision R10).
 *
 * Owned by the `engagement` module (master plan §4, M5). The moderator's window onto a reported thread has no REST endpoint: the portal's
 * admin console calls the service from Server Actions, as for the other moderation doors.
 *
 * One thread per (listing, seeker). A thread whose listing is no longer available, or whose pair is blocked, stays readable and refuses
 * every send (`conversation_closed`, `conversation_blocked`). Images go straight to the PRIVATE bucket: `requestAttachmentUpload` mints
 * the key and a presigned PUT, the client uploads, then `sendMessage` sends the keys; a read is a five-minute presigned GET handed only
 * to a participant. Realtime is the SSE topics `conversation:<id>` and `inbox:<profile_id>` on `GET /v1/events`: a client that hears one
 * refetches.
 *
 * Offers (S5.2, spec `engagement.md` §2): a seeker offers on a listing, the two counter each other up to a cap, and accepting puts the
 * listing `under_offer` and declines every rival in one transaction. Every step posts an `offer` card into the thread; a card is rendered
 * from the LIVE offer (`messageView.offer`), so it always shows the current state and the buttons that apply to the person looking.
 *
 * Viewings (S5.3, spec `engagement.md` §3): a seeker proposes one to three times, the lister confirms one (or proposes others, which the
 * seeker confirms). Every step posts a `viewing` card; like an offer's it is rendered from the LIVE viewing (`messageView.viewing`). The exact
 * pin and the lister's meeting note are in `location` / `meeting_note` only while the viewing is confirmed or completed.
 *
 * Times are ISO 8601, ids are UUIDs, money is ETB. An amount goes in as a number and comes out as a decimal string.
 */

import { defineEndpoint, z } from './define';

const id = z.guid();

export const conversationStatus = z.enum(['open', 'closed', 'blocked']);
export const messageKind = z.enum(['text', 'image', 'offer', 'viewing', 'system']);
export const inboxBox = z.enum(['all', 'buying', 'listings', 'archived']);
export const safetyHint = z.enum(['phone', 'payment']);
export const reportReason = z.enum(['spam', 'harassment', 'scam', 'inappropriate', 'other']);

export const counterpart = z.object({
  id,
  name: z.string(),
  avatar: z.string().nullable(),
  trust_badges: z.array(z.string()),
  status_badges: z.array(z.string()),
});

export const conversationView = z.object({
  id,
  listing: z.object({
    id,
    reference_number: z.string(),
    title: z.string(),
    price: z.string(),
    purpose: z.string(),
    status: z.string(),
    photo: z.string().nullable(),
  }),
  my_role: z.enum(['seeker', 'lister']),
  status: conversationStatus,
  closed_reason: z.string().nullable(),
  can_send: z.boolean(),
  counterpart,
  last_message: z
    .object({ kind: messageKind, body: z.string().nullable(), sender_id: id.nullable(), deleted: z.boolean(), at: z.string() })
    .nullable(),
  unread_count: z.number().int(),
  muted: z.boolean(),
  archived: z.boolean(),
});

export const conversationHeader = conversationView.extend({
  read_seq: z.number().int(),
  counterpart_read_seq: z.number().int(),
});

export const offerStatus = z.enum(['pending', 'countered', 'accepted', 'declined', 'withdrawn', 'expired', 'rescinded']);
export const offerEventKind = z.enum(['submitted', 'countered', 'accepted', 'declined', 'withdrawn', 'expired', 'rescinded']);
export const offerBox = z.enum(['made', 'received']);
export const offerFilter = z.enum(['open', 'accepted', 'closed']);

/** What the caller may do with an offer right now (the server decides; a client never re-derives it). */
export const offerActions = z.object({
  accept: z.boolean(),
  decline: z.boolean(),
  counter: z.boolean(),
  withdraw: z.boolean(),
  rescind: z.boolean(),
});

/** The offer itself: what a card in a thread shows. */
export const offerCore = z.object({
  id,
  conversation_id: id,
  status: offerStatus,
  purpose: z.enum(['rent', 'sale']),
  /** The amount on the table now (the last counter, or the first offer). Monthly rent for a rent offer. */
  amount: z.string(),
  currency: z.literal('ETB'),
  /** The listing's price when the offer was made. */
  asking_price: z.string(),
  move_in_date: z.string().nullable(),
  lease_term_months: z.number().int().nullable(),
  financing_note: z.string().nullable(),
  message: z.string().nullable(),
  decline_reason: z.string().nullable(),
  counter_count: z.number().int(),
  /** How many counters the caller has used, and how many each side may make. */
  my_counters: z.number().int(),
  counter_cap: z.number().int(),
  my_role: z.enum(['seeker', 'lister']),
  /** The other side made the last move, so accept, decline and counter are the caller's. */
  awaiting_me: z.boolean(),
  can: offerActions,
  last_actor_id: id,
  expires_at: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

/** An offer with the listing and the other person: a row of "My offers" and "Offers received". */
export const offerView = offerCore.extend({
  listing: z.object({
    id,
    reference_number: z.string(),
    title: z.string(),
    price: z.string(),
    purpose: z.string(),
    status: z.string(),
    photo: z.string().nullable(),
  }),
  counterpart,
});

export const offerEvent = z.object({
  id,
  event: offerEventKind,
  actor_id: id.nullable(),
  /** `mine` is false for the system. */
  mine: z.boolean(),
  amount: z.string().nullable(),
  note: z.string().nullable(),
  at: z.string(),
});

export const offerDetail = offerView.extend({ events: z.array(offerEvent) });

// ---------------------------------------------------------------------------------------------
// Viewings (S5.3): the shapes. A card in a thread carries `viewingCore`, a list row `viewingView`.
// ---------------------------------------------------------------------------------------------

export const viewingStatus = z.enum(['requested', 'rescheduled', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show', 'expired']);
export const viewingEventKind = viewingStatus;
export const viewingBox = z.enum(['made', 'received']);
export const viewingFilter = z.enum(['open', 'done', 'closed']);

/** One time on the table: ISO 8601 with an offset, 15 minutes to 3 hours long. */
export const viewingSlot = z.object({ starts_at: z.string().max(40), ends_at: z.string().max(40) });

/** What the caller may do with a viewing right now (the server decides; a client never re-derives it). */
export const viewingActions = z.object({
  confirm: z.boolean(),
  decline: z.boolean(),
  reschedule: z.boolean(),
  cancel: z.boolean(),
  complete: z.boolean(),
  no_show: z.boolean(),
});

/** The exact pin of the property. Present only while the viewing is confirmed or completed. */
export const viewingLocation = z.object({ lat: z.number(), lng: z.number(), area: z.string() });

/** The viewing itself: what a card in a thread shows. */
export const viewingCore = z.object({
  id,
  conversation_id: id,
  status: viewingStatus,
  my_role: z.enum(['seeker', 'lister']),
  /** The times on the table (one to three, sorted); the confirmed one is `confirmed_slot`. */
  slots: z.array(viewingSlot),
  /** Who put the times on the table: the other side confirms. */
  proposed_by: id,
  /** The other side put times on the table and the caller has to answer. */
  awaiting_me: z.boolean(),
  confirmed_slot: viewingSlot.nullable(),
  seeker_note: z.string().nullable(),
  /** The lister's note; the seeker reads it once the viewing is confirmed. */
  meeting_note: z.string().nullable(),
  decline_reason: z.string().nullable(),
  cancel_reason: z.string().nullable(),
  cancelled_by: id.nullable(),
  location: viewingLocation.nullable(),
  can: viewingActions,
  confirmed_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

/** A viewing with the listing and the other person: a row of "My viewings" and of the lister's list. */
export const viewingView = viewingCore.extend({
  listing: z.object({
    id,
    reference_number: z.string(),
    title: z.string(),
    price: z.string(),
    purpose: z.string(),
    status: z.string(),
    photo: z.string().nullable(),
    /** "Bole, Addis Ababa". */
    area: z.string(),
  }),
  counterpart,
});

export const viewingEvent = z.object({
  id,
  event: viewingEventKind,
  actor_id: id.nullable(),
  mine: z.boolean(),
  note: z.string().nullable(),
  at: z.string(),
});

export const viewingDetail = viewingView.extend({ events: z.array(viewingEvent) });

export const messageView = z.object({
  id,
  conversation_id: id,
  seq: z.number().int(),
  sender_id: id.nullable(),
  mine: z.boolean(),
  kind: messageKind,
  body: z.string().nullable(),
  attachments: z.array(z.object({ key: z.string(), url: z.string().nullable() })),
  ref_offer_id: id.nullable(),
  ref_viewing_id: id.nullable(),
  /** For an `offer` card: the live offer. `null` for every other kind. */
  offer: offerCore.nullable(),
  /** For a `viewing` card: the live viewing. `null` for every other kind. */
  viewing: viewingCore.nullable(),
  system_code: z.string().nullable(),
  system_vars: z.record(z.string(), z.unknown()),
  client_id: id.nullable(),
  created_at: z.string(),
  edited_at: z.string().nullable(),
  deleted: z.boolean(),
});

const THREAD_ERRORS = ['forbidden', 'account_suspended', 'conversation_not_found'] as const;
const SEND_ERRORS = [
  ...THREAD_ERRORS,
  'conversation_closed',
  'conversation_blocked',
  'phone_not_verified',
  'invalid_message',
  'message_too_long',
  'too_many_attachments',
  'invalid_attachment_key',
  'attachment_not_uploaded',
] as const;

export const openConversation = defineEndpoint({
  method: 'POST',
  path: '/conversations',
  auth: 'required',
  input: z.object({ listing_id: id }),
  output: z.object({ conversation_id: id, created: z.boolean() }),
  errors: [
    'forbidden',
    'account_suspended',
    'listing_not_found',
    'listing_unavailable',
    'phone_not_verified',
    'conversation_blocked',
    'conversation_limit_reached',
  ],
  summary: 'Message the lister: opens the caller\'s thread for a listing, or returns the one that exists (idempotent). Ten new threads an hour, fifty a day.',
});

export const listConversations = defineEndpoint({
  method: 'GET',
  path: '/conversations',
  auth: 'required',
  input: z.object({
    box: inboxBox.optional(),
    q: z.string().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    before: z.string().max(40).optional(),
  }),
  output: z.object({ items: z.array(conversationView), next_before: z.string().nullable() }),
  errors: ['forbidden'],
  summary: 'The inbox: threads with at least one message, newest first. A thread whose other side the caller blocked is not listed.',
});

export const getUnreadCount = defineEndpoint({
  method: 'GET',
  path: '/me/inbox/unread',
  auth: 'required',
  input: z.object({}),
  output: z.object({ count: z.number().int() }),
  errors: ['forbidden'],
  summary: 'The Inbox tab badge: unread messages in threads that are neither archived nor muted.',
});

export const getConversation = defineEndpoint({
  method: 'GET',
  path: '/conversations/:id',
  auth: 'required',
  input: z.object({ id }),
  output: conversationHeader,
  errors: [...THREAD_ERRORS],
  summary: 'One thread\'s header: the listing card, the other person with their badges (never a phone number), the status and the two read pointers.',
});

export const listMessages = defineEndpoint({
  method: 'GET',
  path: '/conversations/:id/messages',
  auth: 'required',
  input: z.object({ id, before: id.optional(), limit: z.coerce.number().int().min(1).max(100).optional() }),
  output: z.object({ items: z.array(messageView), has_more: z.boolean() }),
  errors: [...THREAD_ERRORS],
  summary: 'A page of messages, oldest first within the page; `before` is the id of the oldest message the client has. Hidden messages are left out.',
});

export const sendMessage = defineEndpoint({
  method: 'POST',
  path: '/conversations/:id/messages',
  auth: 'required',
  input: z.object({
    id,
    body: z.string().max(4000).nullable().optional(),
    attachment_keys: z.array(z.string().max(200)).max(5).optional(),
    client_id: id.nullable().optional(),
  }),
  output: z.object({ message: messageView, created: z.boolean(), hint: safetyHint.nullable() }),
  errors: [...SEND_ERRORS],
  summary: 'Send a text or image message (up to 2,000 characters and 5 images). `client_id` makes a retried send one message. `hint` flags a phone number or a payment request (never a block). 30 a minute.',
});

export const editMessage = defineEndpoint({
  method: 'PATCH',
  path: '/messages/:id',
  auth: 'required',
  input: z.object({ id, body: z.string().max(4000) }),
  output: z.object({ message: messageView, hint: safetyHint.nullable() }),
  errors: [
    'forbidden',
    'account_suspended',
    'message_not_found',
    'edit_window_closed',
    'conversation_closed',
    'conversation_blocked',
    'invalid_message',
    'message_too_long',
  ],
  summary: 'Edit the text of your own message within five minutes of sending it.',
});

export const deleteMessage = defineEndpoint({
  method: 'DELETE',
  path: '/messages/:id',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ message: messageView }),
  errors: ['forbidden', 'account_suspended', 'message_not_found', 'delete_window_closed'],
  summary: 'Delete your own message for everyone within five minutes; the thread keeps a tombstone. After that, hide it for yourself.',
});

export const hideMessage = defineEndpoint({
  method: 'POST',
  path: '/messages/:id/hide',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ ok: z.literal(true) }),
  errors: ['forbidden', 'account_suspended', 'message_not_found'],
  summary: 'Hide a message from your own view; the other side still sees it.',
});

export const reportMessage = defineEndpoint({
  method: 'POST',
  path: '/messages/:id/report',
  auth: 'required',
  input: z.object({ id, reason: reportReason, note: z.string().max(500).nullable().optional() }),
  output: z.object({ report_id: id }),
  errors: ['forbidden', 'account_suspended', 'message_not_found', 'invalid_reason', 'invalid_note', 'cannot_report_own_message', 'invalid_message'],
  summary: 'Report a message of the other side: the thread joins the moderators\' queue, who can read only reported threads.',
});

export const markRead = defineEndpoint({
  method: 'POST',
  path: '/conversations/:id/read',
  auth: 'required',
  input: z.object({ id, message_id: id.nullable().optional() }),
  output: z.object({ last_read_message_id: id.nullable() }),
  errors: [...THREAD_ERRORS, 'message_not_found'],
  summary: 'Move the caller\'s read pointer up to a message (the newest when omitted). It never moves back.',
});

export const setArchived = defineEndpoint({
  method: 'POST',
  path: '/conversations/:id/archive',
  auth: 'required',
  input: z.object({ id, archived: z.boolean() }),
  output: z.object({ archived: z.boolean(), muted: z.boolean() }),
  errors: [...THREAD_ERRORS],
  summary: 'Archive or restore the caller\'s side of a thread. A new message from the other side brings it back.',
});

export const setMuted = defineEndpoint({
  method: 'POST',
  path: '/conversations/:id/mute',
  auth: 'required',
  input: z.object({ id, muted: z.boolean() }),
  output: z.object({ archived: z.boolean(), muted: z.boolean() }),
  errors: [...THREAD_ERRORS],
  summary: 'Mute or unmute a thread: no push, no digest, and its unread count stays out of the badge.',
});

export const requestAttachmentUpload = defineEndpoint({
  method: 'POST',
  path: '/conversations/:id/attachment-upload',
  auth: 'required',
  input: z.object({ id, content_type: z.string().max(60), size_bytes: z.number().int() }),
  output: z.object({ key: z.string(), upload_url: z.string(), content_type: z.string(), expires_in: z.number().int() }),
  errors: [...THREAD_ERRORS, 'conversation_closed', 'conversation_blocked', 'unsupported_format', 'file_too_large'],
  summary: 'A presigned PUT into the private bucket for one image (JPG, PNG or WebP, up to 10 MB). Send the key back in the message.',
});

export const blockUser = defineEndpoint({
  method: 'POST',
  path: '/users/:id/block',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ ok: z.literal(true) }),
  errors: ['forbidden', 'account_suspended', 'cannot_block_self', 'profile_not_found'],
  summary: 'Block a person: no new messages either way, offers and viewings between the pair refused, the thread hidden from the blocker. Idempotent.',
});

export const unblockUser = defineEndpoint({
  method: 'DELETE',
  path: '/users/:id/block',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ ok: z.literal(true) }),
  errors: ['forbidden', 'account_suspended'],
  summary: 'Lift a block. The pair\'s threads open again if their listing is still available.',
});

export const listBlockedUsers = defineEndpoint({
  method: 'GET',
  path: '/me/blocks',
  auth: 'required',
  input: z.object({}),
  output: z.object({
    items: z.array(z.object({ profile_id: id, name: z.string(), avatar: z.string().nullable(), blocked_at: z.string() })),
  }),
  errors: ['forbidden', 'account_suspended'],
  summary: 'The people the caller has blocked, newest first.',
});

// ---------------------------------------------------------------------------------------------
// Offers (S5.2)
// ---------------------------------------------------------------------------------------------

const OFFER_ERRORS = ['forbidden', 'account_suspended', 'offer_not_found'] as const;
const OFFER_MOVE_ERRORS = [...OFFER_ERRORS, 'offer_not_open', 'offer_not_your_turn', 'conversation_blocked', 'phone_not_verified', 'invalid_offer'] as const;
const amount = z.number().positive().max(1_000_000_000_000);

// The paths avoid the v1 compatibility routes that still answer 410 (`POST /offers`, `GET /offers`, `POST /offers/:id/withdraw`; the retired
// RPCs `submit_offer`, `get_my_offers`, `withdraw_offer` in `apps/api/src/rpc/http-map.ts`): a submit hangs off its listing, the lists hang off
// `/me`, and the seeker's take-back is `retract` until S7.3 deletes the stubs.
export const submitOffer = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/offers',
  auth: 'required',
  input: z.object({
    /** The listing the offer is on. */
    id,
    amount,
    /** Rent only, `YYYY-MM-DD`: today or later, at most a year ahead. */
    move_in_date: z.string().max(10).nullable().optional(),
    /** Rent only, 1 to 120. */
    lease_term_months: z.number().int().nullable().optional(),
    /** Sale only, up to 300 characters. */
    financing_note: z.string().max(400).nullable().optional(),
    message: z.string().max(600).nullable().optional(),
  }),
  output: z.object({ offer: offerView, conversation_id: id }),
  errors: [
    'forbidden',
    'account_suspended',
    'listing_not_found',
    'listing_unavailable',
    'listing_under_offer',
    'cannot_offer_own_listing',
    'phone_not_verified',
    'conversation_blocked',
    'conversation_limit_reached',
    'offer_amount_out_of_range',
    'offer_already_open',
    'invalid_offer',
  ],
  summary: 'Make an offer on an `active` listing: monthly rent, move-in date and lease term for a rent listing; a price and an optional financing note for a sale. The amount must be within -50% to +20% of the price. One open offer per listing. Opens the thread if there is none, and posts an offer card.',
});

export const listOffers = defineEndpoint({
  method: 'GET',
  path: '/me/offers',
  auth: 'required',
  input: z.object({
    box: offerBox,
    status: offerFilter.optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    before: z.string().max(40).optional(),
  }),
  output: z.object({ items: z.array(offerView), next_before: z.string().nullable() }),
  errors: ['forbidden', 'account_suspended'],
  summary: '"My offers" (`box=made`, the seeker\'s) or "Offers received" (`box=received`, the lister\'s), most recently moved first. `status` narrows to open, accepted or closed.',
});

export const getOffer = defineEndpoint({
  method: 'GET',
  path: '/offers/:id',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ offer: offerDetail }),
  errors: [...OFFER_ERRORS],
  summary: 'One offer with its history. A person who is not one of its two sides gets `offer_not_found`.',
});

export const counterOffer = defineEndpoint({
  method: 'POST',
  path: '/offers/:id/counter',
  auth: 'required',
  input: z.object({ id, amount, note: z.string().max(600).nullable().optional() }),
  output: z.object({ offer: offerView }),
  errors: [...OFFER_MOVE_ERRORS, 'listing_unavailable', 'offer_amount_out_of_range', 'offer_counter_cap_reached'],
  summary: 'Counter with a new amount when it is your turn (the other side made the last move). Each side may counter a limited number of times (default 3). The same -50% to +20% band applies.',
});

export const acceptOffer = defineEndpoint({
  method: 'POST',
  path: '/offers/:id/accept',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ offer: offerView, declined_rivals: z.number().int() }),
  errors: [...OFFER_MOVE_ERRORS, 'listing_under_offer', 'listing_unavailable'],
  summary: 'Accept the offer on the table (the side that did not make the last move). In one transaction the listing becomes `under_offer` and every other open offer on it is declined. No phone number is revealed.',
});

export const declineOffer = defineEndpoint({
  method: 'POST',
  path: '/offers/:id/decline',
  auth: 'required',
  input: z.object({ id, reason: z.string().max(400).nullable().optional() }),
  output: z.object({ offer: offerView }),
  errors: [...OFFER_MOVE_ERRORS],
  summary: 'Decline the offer on the table (the side that did not make the last move), with an optional reason.',
});

export const withdrawOffer = defineEndpoint({
  method: 'POST',
  path: '/offers/:id/retract',
  auth: 'required',
  input: z.object({ id, note: z.string().max(600).nullable().optional() }),
  output: z.object({ offer: offerView }),
  errors: [...OFFER_MOVE_ERRORS],
  summary: 'The seeker takes an open offer back, whoever\'s turn it is.',
});

export const rescindOffer = defineEndpoint({
  method: 'POST',
  path: '/offers/:id/rescind',
  auth: 'required',
  input: z.object({ id, note: z.string().max(600).nullable().optional() }),
  output: z.object({ offer: offerView }),
  errors: [...OFFER_MOVE_ERRORS, 'invalid_status'],
  summary: 'Back out of an accepted offer: the lister reopens the listing, or the seeker withdraws. The offer becomes `rescinded` and the listing `active` again.',
});

// ---------------------------------------------------------------------------------------------
// Viewings (S5.3)
// ---------------------------------------------------------------------------------------------

const VIEWING_ERRORS = ['forbidden', 'account_suspended', 'viewing_not_found'] as const;
const VIEWING_MOVE_ERRORS = [...VIEWING_ERRORS, 'viewing_not_open', 'phone_not_verified', 'conversation_blocked', 'invalid_viewing', 'listing_unavailable'] as const;
const VIEWING_SLOT_ERRORS = ['viewing_slots_invalid', 'viewing_slot_too_soon', 'viewing_slot_too_far'] as const;
const viewingSlots = z.array(viewingSlot).min(1).max(3);

// The paths are `/viewings` and `/me/viewings`: the v1 appointment routes (compatibility stubs that answer 410 until S7.3, in
// `apps/api/src/rpc/http-map.ts`) live under another prefix, so nothing collides.
export const requestViewing = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/viewings',
  auth: 'required',
  input: z.object({
    /** The listing to see. */
    id,
    /** One to three times, each 15 minutes to 3 hours long, none overlapping, starting 2 hours to 30 days from now. */
    slots: viewingSlots,
    note: z.string().max(600).nullable().optional(),
  }),
  output: z.object({ viewing: viewingView, conversation_id: id }),
  errors: [
    'forbidden',
    'account_suspended',
    'listing_not_found',
    'listing_unavailable',
    'cannot_view_own_listing',
    'phone_not_verified',
    'conversation_blocked',
    'conversation_limit_reached',
    'viewing_already_open',
    'invalid_viewing',
    ...VIEWING_SLOT_ERRORS,
  ],
  summary: 'Ask to see a listing: propose one to three times. One open viewing per listing. Opens the thread if there is none, and posts a viewing card. The exact location stays hidden until the lister confirms.',
});

export const listViewings = defineEndpoint({
  method: 'GET',
  path: '/me/viewings',
  auth: 'required',
  input: z.object({
    box: viewingBox,
    status: viewingFilter.optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    before: z.string().max(40).optional(),
  }),
  output: z.object({ items: z.array(viewingView), next_before: z.string().nullable() }),
  errors: ['forbidden', 'account_suspended'],
  summary: '"My viewings" (`box=made`, the seeker\'s) or the lister\'s list (`box=received`). `status=open` lists what is still to happen, soonest first; `done` is completed and no-shows; `closed` is declined, cancelled and expired.',
});

export const getViewing = defineEndpoint({
  method: 'GET',
  path: '/viewings/:id',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ viewing: viewingDetail }),
  errors: [...VIEWING_ERRORS],
  summary: 'One viewing with its history. `location` (the exact pin) and the lister\'s `meeting_note` are present only while it is confirmed or completed. A person who is not one of its two sides gets `viewing_not_found`.',
});

export const confirmViewing = defineEndpoint({
  method: 'POST',
  path: '/viewings/:id/confirm',
  auth: 'required',
  input: z.object({
    id,
    /** The `starts_at` of the one time that suits, as it is in `slots`. */
    starts_at: z.string().max(40),
    /** The lister only: "ring the bell at gate 2". Up to 300 characters. */
    meeting_note: z.string().max(400).nullable().optional(),
  }),
  output: z.object({ viewing: viewingView }),
  errors: [...VIEWING_MOVE_ERRORS, 'viewing_not_your_turn', 'viewing_slot_not_offered', 'viewing_slot_passed'],
  summary: 'Confirm one of the times on the table. The side that did not propose them confirms: the lister a request, the seeker a reschedule. The exact location is revealed to the seeker.',
});

export const declineViewing = defineEndpoint({
  method: 'POST',
  path: '/viewings/:id/decline',
  auth: 'required',
  input: z.object({ id, reason: z.string().max(400).nullable().optional() }),
  output: z.object({ viewing: viewingView }),
  errors: [...VIEWING_MOVE_ERRORS],
  summary: 'The lister turns a requested viewing down, with an optional reason.',
});

export const rescheduleViewing = defineEndpoint({
  method: 'POST',
  path: '/viewings/:id/reschedule',
  auth: 'required',
  input: z.object({
    id,
    slots: viewingSlots,
    meeting_note: z.string().max(400).nullable().optional(),
    note: z.string().max(600).nullable().optional(),
  }),
  output: z.object({ viewing: viewingView }),
  errors: [...VIEWING_MOVE_ERRORS, ...VIEWING_SLOT_ERRORS],
  summary: 'The lister proposes other times for a requested or confirmed viewing. A confirmed time is cleared; the seeker confirms one of the new ones.',
});

export const cancelViewing = defineEndpoint({
  method: 'POST',
  path: '/viewings/:id/cancel',
  auth: 'required',
  input: z.object({ id, reason: z.string().max(400).nullable().optional() }),
  output: z.object({ viewing: viewingView }),
  errors: [...VIEWING_MOVE_ERRORS],
  summary: 'Either side cancels a requested, rescheduled or confirmed viewing, with an optional reason.',
});

export const completeViewing = defineEndpoint({
  method: 'POST',
  path: '/viewings/:id/complete',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ viewing: viewingView }),
  errors: [...VIEWING_MOVE_ERRORS, 'viewing_not_over'],
  summary: 'The lister records that a confirmed viewing took place. Only after its slot has ended.',
});

export const markViewingNoShow = defineEndpoint({
  method: 'POST',
  path: '/viewings/:id/no-show',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ viewing: viewingView }),
  errors: [...VIEWING_MOVE_ERRORS, 'viewing_not_over'],
  summary: 'The lister records that the seeker did not come to a confirmed viewing. Only after its slot has ended.',
});

export const getViewingCalendar = defineEndpoint({
  method: 'GET',
  path: '/viewings/:id/calendar',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ filename: z.string(), content_type: z.literal('text/calendar'), ics: z.string() }),
  errors: [...VIEWING_ERRORS, 'viewing_not_confirmed'],
  summary: 'The `.ics` file of a confirmed viewing, for "Add to calendar": the slot, the area, the exact pin and the meeting note. Any other status is `viewing_not_confirmed`.',
});

// ---------------------------------------------------------------------------------------------
// Contact reveal and lister analytics (S5.4, spec `engagement.md` §4 and §6, decision D13)
// ---------------------------------------------------------------------------------------------
//
// The lister's phone number is in no listing read. `revealPhone` is the only way to it: a signed-in, phone-verified member, a listing that is
// live now, and at most `reveal_daily_limit` (20) different listings in 24 hours; every reveal is logged and counts as an contact in the lister's
// analytics (the lister sees counts, never who). `recordListingEvents` is how a client reports the two things only it can see (a card shown,
// a detail page opened); the server writes every other event itself.

export const contactChannel = z.enum(['phone', 'whatsapp', 'telegram']);
export const listingEventSource = z.enum(['organic', 'premium', 'featured']);

export const listingCounters = z.object({
  impressions: z.number().int(),
  views: z.number().int(),
  favorites: z.number().int(),
  reveals: z.number().int(),
  conversations: z.number().int(),
  offers: z.number().int(),
  viewings: z.number().int(),
});

export const revealPhone = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/reveal-phone',
  auth: 'required',
  input: z.object({
    id,
    /** Which button asked: Call and Copy use `phone`, WhatsApp `whatsapp`, Telegram `telegram`. Omitted: the lister's first enabled channel. */
    channel: contactChannel.optional(),
  }),
  output: z.object({
    /** The number, only when the lister offers Call or WhatsApp. */
    phone: z.string().nullable(),
    /** The Telegram username without `@`, only when the lister offers Telegram. */
    telegram_username: z.string().nullable(),
    /** Every channel the lister offers, in display order. */
    channels: z.array(contactChannel),
    channel: contactChannel,
    /** How many more listings the member can reveal in the next 24 hours. */
    reveals_left: z.number().int(),
  }),
  errors: [
    'forbidden',
    'account_suspended',
    'unauthenticated',
    'listing_not_found',
    'listing_unavailable',
    'cannot_reveal_own_listing',
    'phone_not_verified',
    'lister_phone_unavailable',
    'contact_channel_disabled',
    'reveal_limit_reached',
  ],
  summary: "Show the lister's contact (number and/or Telegram username, whichever they switched on): a signed-in member with a verified phone, on a live listing that is not their own. Logged; 20 different listings a day.",
});

export const getListingContactChannels = defineEndpoint({
  method: 'GET',
  path: '/listings/:id/contact-channels',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ channels: z.array(contactChannel) }),
  errors: [],
  summary: 'Which contact channels (phone, whatsapp, telegram) the lister of a live listing offers. Names only, never a number or a username. Empty: chat only. Signed-in callers only, like the reveal itself.',
});

export const contactPreferences = z.object({
  channels: z.array(contactChannel),
  telegram_username: z.string().nullable(),
  /** Call and WhatsApp need a verified phone. */
  phone_verified: z.boolean(),
});

export const getContactPreferences = defineEndpoint({
  method: 'GET',
  path: '/me/contact-preferences',
  auth: 'required',
  input: z.object({}),
  output: contactPreferences,
  errors: ['unauthenticated', 'forbidden'],
  summary: 'Which of Call, WhatsApp and Telegram the caller offers seekers after "Show contact" (chat is always on).',
});

export const setContactPreferences = defineEndpoint({
  method: 'PUT',
  path: '/me/contact-preferences',
  auth: 'required',
  input: z.object({
    channels: z.array(contactChannel).max(3),
    /** Required when `telegram` is chosen: 5-32 letters, digits or underscores, starting with a letter. `@` and t.me links are accepted. */
    telegram_username: z.string().max(100).nullable().optional(),
  }),
  output: contactPreferences,
  errors: [
    'unauthenticated',
    'forbidden',
    'account_suspended',
    'invalid_contact_channel',
    'telegram_username_required',
    'telegram_username_invalid',
    'phone_not_verified',
  ],
  summary: 'Choose which contact channels seekers are offered. Call and WhatsApp need a verified phone; Telegram needs a username. An empty list means chat only.',
});

export const recordListingEvents = defineEndpoint({
  method: 'POST',
  path: '/listing-events',
  auth: 'required',
  input: z.object({
    events: z
      .array(
        z.object({
          listing_id: id,
          kind: z.enum(['impression', 'view']),
          /** What the card was shown under; a `premium` or `featured` claim counts only while the listing has that boost live. */
          source: listingEventSource.optional(),
          /** A random id the client keeps per install or browser, so a page seen five times is one view. */
          session_id: id.optional(),
        }),
      )
      .min(1)
      .max(50),
  }),
  output: z.object({ recorded: z.number().int() }),
  errors: ['too_many_events'],
  summary: 'Report impressions (a card shown in a search, a carousel or the Premium strip) and detail views, up to 50 at a time. The lister\'s own views and listings nobody can see are ignored.',
});

const analyticsWindow = z.object({ lifetime: listingCounters, d7: listingCounters, d30: listingCounters });

export const listMyListingStats = defineEndpoint({
  method: 'GET',
  path: '/me/listing-stats',
  auth: 'required',
  input: z.object({}),
  output: z.object({
    plan_analytics: z.boolean(),
    items: z.array(z.object({ listing_id: id, title: z.string(), status: z.string() }).extend(analyticsWindow.shape)),
  }),
  errors: ['forbidden', 'account_suspended'],
  summary: 'The caller\'s own listings with their counters (impressions, views, favorites, phone reveals, conversations, offers, viewings): all time, the last 7 and the last 30 days. For everyone.',
});

export const getListingAnalytics = defineEndpoint({
  method: 'GET',
  path: '/listings/:id/analytics',
  auth: 'required',
  input: z.object({
    id,
    /** 30 or 90; only a plan with analytics gets the trend. */
    days: z.coerce.number().int().optional(),
  }),
  output: z.object({
    listing_id: id,
    title: z.string(),
    status: z.string(),
    plan_analytics: z.boolean(),
    totals: analyticsWindow,
    /** `null` unless the lister's plan includes analytics. */
    trend: z
      .object({
        days: z.number().int(),
        series: z.array(z.object({ day: z.string() }).extend(listingCounters.shape)),
        sources: z.array(z.object({ source: listingEventSource, impressions: z.number().int(), views: z.number().int() })),
        /** `null` below five similar listings. */
        benchmark: z
          .object({
            sample: z.number().int(),
            median: z.object({ impressions: z.number(), views: z.number(), favorites: z.number(), contacts: z.number() }),
            mine: z.object({ impressions: z.number(), views: z.number(), favorites: z.number(), contacts: z.number() }),
          })
          .nullable(),
      })
      .nullable(),
  }),
  errors: ['forbidden', 'account_suspended', 'listing_not_found', 'analytics_not_in_plan'],
  summary: 'One listing\'s analytics. Counters for everyone; the 30 or 90 day trend, the split by source (organic, Premium, Featured) and the comparison with similar listings for plans with analytics.',
});
