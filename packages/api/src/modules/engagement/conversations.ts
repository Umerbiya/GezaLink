/**
 * `engagement` — conversations: the lister's and the seeker's side of a thread (spec `engagement.md` §1, decision R10).
 *
 * One thread per (listing, seeker). What is here: open (idempotent), the inbox, one thread's header, the messages, send, edit and delete
 * (five minutes), hide for yourself, mark read, archive, mute, block and unblock, report, and the presigned image upload. The tables are
 * written only by the SQL doors of migration `20261206100000_v2_messaging` (`authenticated` has no write grant); this file authorizes with
 * the matrix, applies the limits that need a store (Redis) or a bucket, cleans the text and calls the door.
 *
 * Authorization (`docs/architecture/permission-matrix.md` note 11): a participant READS as `conversation.read` and WRITES as `message.send`
 * (both `own`, with the thread's two people as `participantIds`); opening is `conversation.start` (the lister of the listing is refused),
 * blocking is `user.block`. A person who is not in a thread gets `conversation_not_found`, never `forbidden`: the answer must not say that
 * the thread exists. Row security says the same thing one layer down, so a missed check here still reads nothing.
 *
 * The status of a thread (open, closed, blocked) is derived in SQL (`_conversation_sync`) from a block between the pair and the listing no
 * longer being discoverable; nothing here writes it. A closed or blocked thread stays readable, and every send, edit, upload and new
 * offer is refused with `conversation_closed` / `conversation_blocked`.
 *
 * Image attachments sit in the PRIVATE bucket under `messages/<conversation>/`: the key is minted here, the upload is a presigned PUT, a
 * send checks the object exists (fail-closed) and a read is a five-minute presigned GET handed only to a participant.
 *
 * Everything with a side effect outside the database is injected (`ConversationDeps`) so the service is tested without Redis or R2.
 */

import { randomUUID } from 'node:crypto';

import { DomainError } from '../../core/errors';
import { withListingReferences } from '../../listing-reference';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { slidingWindowAllow } from '../../redis';
import { deleteStorageObjects, presignStorageGet, presignStoragePut } from '../../storage';
import { checkUploadedObjects } from '../../storage/upload-size';
import { loadOfferCores, type OfferCore } from './offers';
import { loadViewingCores, type ViewingCore } from './viewings';
import { defaultConversationDeps, door, type ConversationDeps } from './plumbing';

export { defaultConversationDeps, type ConversationDeps };
import {
  ATTACHMENT_PRESIGN_GET_SECONDS,
  ATTACHMENT_PRESIGN_PUT_SECONDS,
  attachmentPrefix,
  cleanMessageBody,
  detectSafetyHint,
  imageExtension,
  INBOX_BOXES,
  isAttachmentKeyOf,
  MESSAGE_MAX_ATTACHMENT_BYTES,
  MESSAGE_MAX_ATTACHMENTS,
  MESSAGE_MAX_LENGTH,
  MESSAGE_REPORT_REASONS,
  RATE_WINDOWS,
  rateKeys,
  validateImage,
  type InboxBox,
  type MessageReportReason,
  type SafetyHint,
} from './rules';

// ---------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------

export type ConversationStatusValue = 'open' | 'closed' | 'blocked';
export type MessageKindValue = 'text' | 'image' | 'offer' | 'viewing' | 'system';

export interface Counterpart {
  id: string;
  /** An agency's business name wins over the person's. Never a phone number or an email. */
  name: string;
  /** A storage key (the media CDN resolves it); `null` when there is none. */
  avatar: string | null;
  trust_badges: string[];
  status_badges: string[];
}

export interface ConversationView {
  id: string;
  listing: { id: string; reference_number: string; title: string; price: string; purpose: string; status: string; photo: string | null };
  my_role: 'seeker' | 'lister';
  status: ConversationStatusValue;
  /** Why the thread is not open: `blocked`, or the listing's status. */
  closed_reason: string | null;
  can_send: boolean;
  counterpart: Counterpart;
  last_message: { kind: MessageKindValue; body: string | null; sender_id: string | null; deleted: boolean; at: string } | null;
  unread_count: number;
  muted: boolean;
  archived: boolean;
}

export interface ConversationHeader extends ConversationView {
  /** The newest message of the thread's order the caller has read (`seq`), and the other side has read. For the "seen" tick. */
  read_seq: number;
  counterpart_read_seq: number;
}

export interface MessageView {
  id: string;
  conversation_id: string;
  /** The thread's total order. */
  seq: number;
  sender_id: string | null;
  mine: boolean;
  kind: MessageKindValue;
  body: string | null;
  attachments: Array<{ key: string; url: string | null }>;
  ref_offer_id: string | null;
  ref_viewing_id: string | null;
  /** For an `offer` card: the live offer, as the reader sees it (S5.2). */
  offer: OfferCore | null;
  /** For a `viewing` card: the live viewing, as the reader sees it (S5.3). */
  viewing: ViewingCore | null;
  /** For a system line: a code each client renders in the reader's language, and its variables. */
  system_code: string | null;
  system_vars: Record<string, unknown>;
  client_id: string | null;
  created_at: string;
  edited_at: string | null;
  deleted: boolean;
}

// ---------------------------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------------------------

interface Thread {
  id: string;
  listing_id: string;
  seeker_id: string;
  lister_id: string;
  status: ConversationStatusValue;
}

/** The thread, if the caller is in it (row security); `conversation_not_found` otherwise, whether or not it exists. */
async function loadThread(tx: Tx, id: string): Promise<Thread> {
  const rows = await tx.$queryRaw<Thread[]>`
    SELECT id, listing_id, seeker_id, lister_id, status::text AS status FROM public.conversations WHERE id = ${id}::uuid`;
  if (!rows[0]) throw new DomainError('conversation_not_found');
  return rows[0];
}

async function loadThreadOfMessage(tx: Tx, messageId: string): Promise<Thread & { message_id: string }> {
  const rows = await tx.$queryRaw<Array<Thread & { message_id: string }>>`
    SELECT c.id, c.listing_id, c.seeker_id, c.lister_id, c.status::text AS status, m.id AS message_id
      FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id WHERE m.id = ${messageId}::uuid`;
  if (!rows[0]) throw new DomainError('message_not_found');
  return rows[0];
}

const scope = (t: Pick<Thread, 'seeker_id' | 'lister_id'>) => ({ participantIds: [t.seeker_id, t.lister_id] as const });

function assertOpen(thread: Thread): void {
  if (thread.status === 'blocked') throw new DomainError('conversation_blocked');
  if (thread.status === 'closed') throw new DomainError('conversation_closed');
}

/** One limit check: `true` when the person is still inside it. The callers throw their own code, so each stays greppable. */
function within(deps: ConversationDeps, key: string, w: { limit: number; windowMs: number }): Promise<boolean> {
  return deps.allow(key, w.limit, w.windowMs);
}

interface MessageRow {
  id: string;
  seq: bigint | number;
  conversation_id: string;
  sender_id: string | null;
  kind: MessageKindValue;
  body: string | null;
  attachment_keys: string[];
  ref_offer_id: string | null;
  ref_viewing_id: string | null;
  system_code: string | null;
  system_vars: Record<string, unknown> | null;
  client_id: string | null;
  created_at: Date;
  edited_at: Date | null;
  deleted_at: Date | null;
}

async function toMessageViews(tx: Tx, rows: MessageRow[], viewer: string, deps: ConversationDeps): Promise<MessageView[]> {
  const views = await Promise.all(
    rows.map(async (r) => {
      const deleted = r.deleted_at !== null;
      // A deleted message shows nothing of what it said, whatever the row still holds (the keys of a deleted account's images stay until the purge).
      const keys = deleted ? [] : r.attachment_keys;
      const attachments = await Promise.all(
        keys.map(async (key) => ({ key, url: await deps.presignGet(key, ATTACHMENT_PRESIGN_GET_SECONDS) })),
      );
      return {
        id: r.id,
        conversation_id: r.conversation_id,
        seq: Number(r.seq),
        sender_id: r.sender_id,
        mine: r.sender_id === viewer,
        kind: r.kind,
        body: deleted ? null : r.body,
        attachments,
        ref_offer_id: r.ref_offer_id,
        ref_viewing_id: r.ref_viewing_id,
        offer: null as OfferCore | null,
        viewing: null as ViewingCore | null,
        system_code: r.system_code,
        system_vars: r.system_vars ?? {},
        client_id: r.client_id,
        created_at: r.created_at.toISOString(),
        edited_at: r.edited_at ? r.edited_at.toISOString() : null,
        deleted,
      } satisfies MessageView;
    }),
  );
  // An offer card shows the LIVE offer (spec §2), so its current state and the actions that apply to this reader are read now, not at send time.
  const offerIds = [...new Set(views.filter((v) => v.kind === 'offer' && v.ref_offer_id).map((v) => v.ref_offer_id as string))];
  if (offerIds.length) {
    const cores = await loadOfferCores(tx, viewer, offerIds);
    for (const v of views) if (v.ref_offer_id) v.offer = cores.get(v.ref_offer_id) ?? null;
  }
  // A viewing card too: the times, the status and the buttons are the live ones, and the exact location is in it only once it is confirmed.
  const viewingIds = [...new Set(views.filter((v) => v.kind === 'viewing' && v.ref_viewing_id).map((v) => v.ref_viewing_id as string))];
  if (viewingIds.length) {
    const cores = await loadViewingCores(tx, viewer, viewingIds);
    for (const v of views) if (v.ref_viewing_id) v.viewing = cores.get(v.ref_viewing_id) ?? null;
  }
  return views;
}

async function loadMessageView(tx: Tx, viewer: string, id: string, deps: ConversationDeps): Promise<MessageView> {
  const rows = await tx.$queryRaw<MessageRow[]>`
    SELECT m.id, m.seq, m.conversation_id, m.sender_id, m.kind::text AS kind, m.body, m.attachment_keys, m.ref_offer_id, m.ref_viewing_id,
           m.system_code, m.system_vars, m.client_id, m.created_at, m.edited_at, m.deleted_at
      FROM public.messages m WHERE m.id = ${id}::uuid`;
  if (!rows[0]) throw new DomainError('message_not_found');
  return (await toMessageViews(tx, rows, viewer, deps))[0]!;
}

interface ChatRow {
  conversation_id: string;
  listing_id: string;
  listing_reference: string;
  listing_title: string;
  listing_price: unknown;
  listing_purpose: string;
  listing_status: string;
  listing_photo: string | null;
  my_role: 'seeker' | 'lister';
  status: ConversationStatusValue;
  closed_reason: string | null;
  counterpart_id: string;
  counterpart_name: string;
  counterpart_avatar: string | null;
  counterpart_trust_badges: string[];
  counterpart_status_badges: string[];
  last_message_at: Date | null;
  last_message_kind: MessageKindValue | null;
  last_message_body: string | null;
  last_message_sender_id: string | null;
  last_message_deleted: boolean | null;
  unread_count: number;
  muted: boolean;
  archived: boolean;
  last_read_message_id: string | null;
  counterpart_last_read_message_id: string | null;
}

function toConversationView(r: ChatRow): ConversationView {
  return {
    id: r.conversation_id,
    listing: {
      id: r.listing_id,
      reference_number: r.listing_reference,
      title: r.listing_title,
      price: String(r.listing_price),
      purpose: r.listing_purpose,
      status: r.listing_status,
      photo: r.listing_photo,
    },
    my_role: r.my_role,
    status: r.status,
    closed_reason: r.closed_reason,
    can_send: r.status === 'open',
    counterpart: {
      id: r.counterpart_id,
      name: r.counterpart_name,
      avatar: r.counterpart_avatar,
      trust_badges: r.counterpart_trust_badges ?? [],
      status_badges: r.counterpart_status_badges ?? [],
    },
    last_message:
      r.last_message_at && r.last_message_kind
        ? {
            kind: r.last_message_kind,
            body: r.last_message_body,
            sender_id: r.last_message_sender_id,
            deleted: r.last_message_deleted === true,
            at: r.last_message_at.toISOString(),
          }
        : null,
    unread_count: r.unread_count,
    muted: r.muted,
    archived: r.archived,
  };
}

// ---------------------------------------------------------------------------------------------
// Open, list, read
// ---------------------------------------------------------------------------------------------

/**
 * "Message lister": opens the caller's thread with the listing's lister, or returns the one that exists, whatever its status (a closed
 * thread stays readable). A new thread needs a signed-in, phone-verified `user` who is not the lister, a listing that is discoverable now
 * and no block between the pair, and counts against 10 new threads an hour and 50 a day.
 */
export async function openConversation(
  tx: Tx,
  actor: Actor,
  input: { listing_id: string },
  deps: ConversationDeps = defaultConversationDeps,
): Promise<{ conversation_id: string; created: boolean }> {
  const existing = await tx.$queryRaw<Array<{ id: string; seeker_id: string; lister_id: string }>>`
    SELECT id, seeker_id, lister_id FROM public.conversations WHERE listing_id = ${input.listing_id}::uuid AND seeker_id = ${actor.id}::uuid`;
  if (existing[0]) {
    assertCan(actor, 'conversation.read', scope(existing[0]));
    return { conversation_id: existing[0].id, created: false };
  }

  // `authenticated` cannot read `listings`: the lister of a listing the caller can see comes from a definer function.
  const listing = await tx.$queryRaw<Array<{ owner_id: string | null }>>`SELECT public._listing_lister(${input.listing_id}::uuid) AS owner_id`;
  if (!listing[0]?.owner_id) throw new DomainError('listing_not_found');
  assertCan(actor, 'conversation.start', { listingOwnerId: listing[0].owner_id });

  if (!(await within(deps, rateKeys.conversationsHour(actor.id), RATE_WINDOWS.conversationsHour))) throw new DomainError('conversation_limit_reached');
  if (!(await within(deps, rateKeys.conversationsDay(actor.id), RATE_WINDOWS.conversationsDay))) throw new DomainError('conversation_limit_reached');

  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ conversation_id: string; created: boolean }>>`
      SELECT conversation_id, created FROM public._open_conversation(${input.listing_id}::uuid)`,
  );
  return { conversation_id: rows[0]!.conversation_id, created: rows[0]!.created };
}

export interface ListConversationsInput {
  box?: InboxBox;
  /** Searches the listing's title and the other person's name. */
  q?: string;
  limit?: number;
  /** The `next_before` of the page before. */
  before?: string;
}

/**
 * The inbox: threads with at least one message, newest first. `box`: `all` (not archived), `buying` (I am the seeker), `listings` (I am the
 * lister), `archived`. A thread the caller blocked the other side of is not listed.
 */
export async function listConversations(
  tx: Tx,
  actor: Actor,
  input: ListConversationsInput = {},
): Promise<{ items: ConversationView[]; next_before: string | null }> {
  assertCan(actor, 'conversation.read', { participantIds: [actor.id] });
  const box = input.box ?? 'all';
  if (!(INBOX_BOXES as readonly string[]).includes(box)) throw new DomainError('invalid_input');
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 30), 1), 100);
  const before = input.before ? new Date(input.before) : null;
  if (before && Number.isNaN(before.getTime())) throw new DomainError('invalid_input');

  const rows = await tx.$queryRaw<ChatRow[]>`
    SELECT * FROM public._my_inbox(${box}, ${input.q?.trim() || null}, ${limit}, ${before}::timestamptz)`;
  const items = (await withListingReferences(tx, rows)).map(toConversationView);
  const last = rows[rows.length - 1];
  return { items, next_before: rows.length === limit && last?.last_message_at ? last.last_message_at.toISOString() : null };
}

/** The unread badge of the Inbox tab (threads not archived or muted). */
export async function getUnreadCount(tx: Tx, actor: Actor): Promise<{ count: number }> {
  assertCan(actor, 'conversation.read', { participantIds: [actor.id] });
  const rows = await tx.$queryRaw<Array<{ n: number }>>`SELECT public._my_unread_count() AS n`;
  return { count: rows[0]?.n ?? 0 };
}

/** One thread's header: the listing card (photo, title, price, status), the other person, and the two read pointers. */
export async function getConversation(tx: Tx, actor: Actor, input: { id: string }): Promise<ConversationHeader> {
  const thread = await loadThread(tx, input.id);
  assertCan(actor, 'conversation.read', scope(thread));
  const rows = await tx.$queryRaw<ChatRow[]>`SELECT * FROM public._my_conversation(${input.id}::uuid)`;
  const row = rows[0];
  if (!row) throw new DomainError('conversation_not_found');
  const ids = [row.last_read_message_id, row.counterpart_last_read_message_id].filter((v): v is string => !!v);
  const seqs = ids.length
    ? await tx.$queryRaw<Array<{ id: string; seq: bigint }>>`SELECT id, seq FROM public.messages WHERE id = ANY(${ids}::uuid[])`
    : [];
  const seqOf = (id: string | null) => Number(seqs.find((s) => s.id === id)?.seq ?? 0);
  return { ...toConversationView((await withListingReferences(tx, [row]))[0]!), read_seq: seqOf(row.last_read_message_id), counterpart_read_seq: seqOf(row.counterpart_last_read_message_id) };
}

/**
 * A page of messages, oldest first within the page. `before` is the id of the oldest message the client already has; `has_more` says there
 * are older ones. Messages the caller hid are left out, a deleted one is a tombstone with no body.
 */
export async function listMessages(
  tx: Tx,
  actor: Actor,
  input: { conversation_id: string; before?: string | null; limit?: number },
  deps: ConversationDeps = defaultConversationDeps,
): Promise<{ items: MessageView[]; has_more: boolean }> {
  const thread = await loadThread(tx, input.conversation_id);
  assertCan(actor, 'conversation.read', scope(thread));
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 30), 1), 100);
  const before = input.before ?? null;

  const rows = await tx.$queryRaw<MessageRow[]>`
    SELECT m.id, m.seq, m.conversation_id, m.sender_id, m.kind::text AS kind, m.body, m.attachment_keys, m.ref_offer_id, m.ref_viewing_id,
           m.system_code, m.system_vars, m.client_id, m.created_at, m.edited_at, m.deleted_at
      FROM public.messages m
     WHERE m.conversation_id = ${input.conversation_id}::uuid
       AND (${before}::uuid IS NULL OR m.seq < (SELECT b.seq FROM public.messages b WHERE b.id = ${before}::uuid AND b.conversation_id = ${input.conversation_id}::uuid))
       AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = ${actor.id}::uuid)
     ORDER BY m.seq DESC
     LIMIT ${limit + 1}`;
  const page = rows.slice(0, limit).reverse();
  return { items: await toMessageViews(tx, page, actor.id, deps), has_more: rows.length > limit };
}

// ---------------------------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------------------------

export interface SendMessageInput {
  conversation_id: string;
  body?: string | null;
  /** Keys from `requestAttachmentUpload`, up to 5. A message with images may carry a caption. */
  attachment_keys?: string[];
  /** A UUID the client makes per message: a retried send (an offline queue, a flaky connection) is one message. */
  client_id?: string | null;
}

export interface SendMessageResult {
  message: MessageView;
  /** `false` when `client_id` had already been sent: the message that exists is returned. */
  created: boolean;
  /** A gentle hint, never a block: the text carries a phone number or a payment request ("never pay before viewing"). */
  hint: SafetyHint | null;
}

/**
 * Sends a text or image message. Refused with `conversation_closed` (the listing is no longer available), `conversation_blocked`,
 * `rate_limited` (30 a minute), `phone_not_verified`, `message_too_long`, `too_many_attachments`, `invalid_attachment_key`,
 * `attachment_not_uploaded` or `file_too_large` (an image over the cap, which is deleted; R2.3).
 */
export async function sendMessage(
  tx: Tx,
  actor: Actor,
  input: SendMessageInput,
  deps: ConversationDeps = defaultConversationDeps,
): Promise<SendMessageResult> {
  const thread = await loadThread(tx, input.conversation_id);
  assertCan(actor, 'message.send', scope(thread));

  const body = cleanMessageBody(input.body);
  if (body && body.length > MESSAGE_MAX_LENGTH) throw new DomainError('message_too_long');
  const keys = [...new Set(input.attachment_keys ?? [])];
  if (keys.length > MESSAGE_MAX_ATTACHMENTS) throw new DomainError('too_many_attachments');
  if (!keys.every((k) => isAttachmentKeyOf(thread.id, k))) throw new DomainError('invalid_attachment_key');
  if (!body && keys.length === 0) throw new DomainError('invalid_message');
  assertOpen(thread);

  if (!(await within(deps, rateKeys.messages(actor.id), RATE_WINDOWS.messages))) throw new DomainError('rate_limited');
  if (keys.length > 0) {
    // Measured, not trusted (R2.3, AUD-030): the HEADs run in parallel; an image over the cap is refused and deleted.
    const stored = await checkUploadedObjects(keys, { maxBytes: MESSAGE_MAX_ATTACHMENT_BYTES, size: deps.objectSize, remove: deps.deleteObjects });
    if (stored === 'file_too_large') throw new DomainError('file_too_large');
    if (stored === 'missing') throw new DomainError('attachment_not_uploaded');
  }

  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ message_id: string; created: boolean }>>`
      SELECT message_id, created FROM public._send_message(${thread.id}::uuid, ${body}, ${keys}::text[], ${input.client_id ?? null}::uuid)`,
  );
  const sent = rows[0]!;
  return { message: await loadMessageView(tx, actor.id, sent.message_id, deps), created: sent.created, hint: detectSafetyHint(body) };
}

/** Edits the text of your own message within five minutes of sending it (`edit_window_closed` after). */
export async function editMessage(
  tx: Tx,
  actor: Actor,
  input: { message_id: string; body: string },
  deps: ConversationDeps = defaultConversationDeps,
): Promise<{ message: MessageView; hint: SafetyHint | null }> {
  const thread = await loadThreadOfMessage(tx, input.message_id);
  assertCan(actor, 'message.send', scope(thread));
  const body = cleanMessageBody(input.body);
  if (body && body.length > MESSAGE_MAX_LENGTH) throw new DomainError('message_too_long');
  await door(tx, () => tx.$queryRaw`SELECT public._edit_message(${input.message_id}::uuid, ${body}) AS at`);
  return { message: await loadMessageView(tx, actor.id, input.message_id, deps), hint: detectSafetyHint(body) };
}

/**
 * Deletes your own message for everyone within five minutes (`delete_window_closed` after: hide it for yourself instead). The thread keeps
 * a tombstone; the images are removed from the bucket unless the message was reported, whose snapshot keeps them for the moderator.
 */
export async function deleteMessage(
  tx: Tx,
  actor: Actor,
  input: { message_id: string },
  deps: ConversationDeps = defaultConversationDeps,
): Promise<{ message: MessageView }> {
  const thread = await loadThreadOfMessage(tx, input.message_id);
  assertCan(actor, 'message.send', scope(thread));
  const rows = await door(tx, () => tx.$queryRaw<Array<{ keys: string[] }>>`SELECT public._delete_message(${input.message_id}::uuid) AS keys`);
  const keys = rows[0]?.keys ?? [];
  if (keys.length > 0) {
    // Best effort: the row no longer points at them, and `media-reconcile` / the retention purge catch what a failed delete leaves.
    await deps.deleteObjects(keys).catch((e) => console.warn('[engagement] could not delete message images', e));
  }
  return { message: await loadMessageView(tx, actor.id, input.message_id, deps) };
}

/** Hides a message from your own view (always allowed on a thread you are in; the other side still sees it). */
export async function hideMessage(tx: Tx, actor: Actor, input: { message_id: string }): Promise<{ ok: true }> {
  const thread = await loadThreadOfMessage(tx, input.message_id);
  assertCan(actor, 'message.send', scope(thread));
  await door(tx, () => tx.$executeRaw`SELECT public._hide_message(${input.message_id}::uuid)`);
  return { ok: true };
}

/** Moves your read pointer up to `message_id` (the newest message when omitted); it never moves back. The other side's "seen" tick follows. */
export async function markRead(
  tx: Tx,
  actor: Actor,
  input: { conversation_id: string; message_id?: string | null },
): Promise<{ last_read_message_id: string | null }> {
  const thread = await loadThread(tx, input.conversation_id);
  assertCan(actor, 'message.send', scope(thread));
  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ id: string | null }>>`SELECT public._mark_conversation_read(${thread.id}::uuid, ${input.message_id ?? null}::uuid) AS id`,
  );
  return { last_read_message_id: rows[0]?.id ?? null };
}

async function setFlags(
  tx: Tx,
  actor: Actor,
  conversationId: string,
  flags: { archived?: boolean; muted?: boolean },
): Promise<{ archived: boolean; muted: boolean }> {
  const thread = await loadThread(tx, conversationId);
  assertCan(actor, 'message.send', scope(thread));
  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ archived: boolean; muted: boolean }>>`
      SELECT archived, muted FROM public._set_conversation_flags(${thread.id}::uuid, ${flags.archived ?? null}::boolean, ${flags.muted ?? null}::boolean)`,
  );
  return rows[0]!;
}

/** Archives or restores the caller's side of a thread. A new message from the other side brings it back. */
export function setArchived(tx: Tx, actor: Actor, input: { conversation_id: string; archived: boolean }) {
  return setFlags(tx, actor, input.conversation_id, { archived: input.archived });
}

/** Mutes or unmutes a thread: no push and no digest for it, and its unread count stays out of the badge. */
export function setMuted(tx: Tx, actor: Actor, input: { conversation_id: string; muted: boolean }) {
  return setFlags(tx, actor, input.conversation_id, { muted: input.muted });
}

// ---------------------------------------------------------------------------------------------
// Block and report
// ---------------------------------------------------------------------------------------------

export interface BlockedUser {
  profile_id: string;
  name: string;
  avatar: string | null;
  blocked_at: string;
}

/**
 * Blocks a person: no new messages either way in any thread of the pair, offers and viewings between them are refused, and the blocker no
 * longer sees the thread in the inbox. The other side sees "You can't reply to this conversation" and is never told why. Idempotent.
 */
export async function blockUser(tx: Tx, actor: Actor, input: { user_id: string }): Promise<{ ok: true }> {
  assertCan(actor, 'user.block');
  await door(tx, () => tx.$executeRaw`SELECT public._block_user(${input.user_id}::uuid)`);
  return { ok: true };
}

export async function unblockUser(tx: Tx, actor: Actor, input: { user_id: string }): Promise<{ ok: true }> {
  assertCan(actor, 'user.block');
  await door(tx, () => tx.$executeRaw`SELECT public._unblock_user(${input.user_id}::uuid)`);
  return { ok: true };
}

export async function listBlockedUsers(tx: Tx, actor: Actor): Promise<{ items: BlockedUser[] }> {
  assertCan(actor, 'user.block');
  const rows = await tx.$queryRaw<Array<{ profile_id: string; name: string; avatar: string | null; blocked_at: Date }>>`
    SELECT profile_id, name, avatar, blocked_at FROM public._my_blocked_users()`;
  return { items: rows.map((r) => ({ profile_id: r.profile_id, name: r.name, avatar: r.avatar, blocked_at: r.blocked_at.toISOString() })) };
}

/**
 * Reports a message of the other side. The thread joins the moderators' queue (and only then can a moderator read it, once, audited);
 * the body is copied so deleting the message afterwards does not erase it. One report per person per message.
 */
export async function reportMessage(
  tx: Tx,
  actor: Actor,
  input: { message_id: string; reason: MessageReportReason; note?: string | null },
): Promise<{ report_id: string }> {
  const thread = await loadThreadOfMessage(tx, input.message_id);
  assertCan(actor, 'message.send', scope(thread));
  if (!(MESSAGE_REPORT_REASONS as readonly string[]).includes(input.reason)) throw new DomainError('invalid_reason');
  const note = cleanMessageBody(input.note);
  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ id: string }>>`SELECT public._report_message(${input.message_id}::uuid, ${input.reason}, ${note}) AS id`,
  );
  return { report_id: rows[0]!.id };
}

// ---------------------------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------------------------

export interface AttachmentUploadSlot {
  /** Where the bytes go. Send this key back in `sendMessage`. */
  key: string;
  upload_url: string;
  content_type: string;
  expires_in: number;
}

/** A presigned PUT for one image (JPG, PNG or WebP, up to 10 MB) of an open thread. The key is minted here, under the thread's own prefix. */
export async function requestAttachmentUpload(
  tx: Tx,
  actor: Actor,
  input: { conversation_id: string; content_type: string; size_bytes: number },
  deps: ConversationDeps = defaultConversationDeps,
): Promise<AttachmentUploadSlot> {
  const thread = await loadThread(tx, input.conversation_id);
  assertCan(actor, 'message.send', scope(thread));
  const bad = validateImage(input.content_type, input.size_bytes);
  if (bad) throw new DomainError(bad);
  assertOpen(thread);
  if (!(await within(deps, rateKeys.uploads(actor.id), RATE_WINDOWS.uploads))) throw new DomainError('rate_limited');
  const ext = imageExtension(input.content_type);
  if (!ext) throw new DomainError('unsupported_format');
  const key = `${attachmentPrefix(thread.id)}${deps.uuid()}.${ext}`;
  const upload_url = await deps.presignPut(key, input.content_type, ATTACHMENT_PRESIGN_PUT_SECONDS);
  return { key, upload_url, content_type: input.content_type, expires_in: ATTACHMENT_PRESIGN_PUT_SECONDS };
}
