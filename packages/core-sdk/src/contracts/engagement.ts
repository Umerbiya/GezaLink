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
 * Times are ISO 8601, ids are UUIDs.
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
