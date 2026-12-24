/**
 * `engagement` — the moderator's window onto a reported thread (spec `engagement.md` §1 Safety, decision R10).
 *
 * A moderator cannot read chat. The one exception is a thread with an OPEN report: `conversation.read_reported` is granted on that fact
 * (`hasOpenReport`, loaded from the database, never from the caller), the SQL function behind it refuses without one and writes an
 * `audit_logs` row (`conversation_read_by_staff`) for every read, and closing the reports ends the access. Admin is held to the same fact in SQL
 * (a step stricter than the matrix, see `docs/architecture/permission-matrix.md` note 11).
 *
 * The queue itself shows no message text: the thread, the listing, how many reports and why. Evidence is the body copied at report time, so a
 * message deleted after the report is still readable here, and so are its images (a presigned GET for the moderator, ten minutes).
 */

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { withListingReferences } from '../../listing-reference';
import { extractPgMessage } from '../../rpc-error';
import { defaultConversationDeps, type ConversationDeps } from './conversations';
import { MODERATION_PRESIGN_GET_SECONDS } from './rules';

export interface ReportedConversation {
  conversation_id: string;
  listing_id: string;
  listing_reference: string;
  listing_title: string;
  open_reports: number;
  first_reported_at: string;
  last_reported_at: string;
  reasons: string[];
}

export interface ReportedMessage {
  id: string;
  seq: number;
  sender_id: string | null;
  kind: string;
  body: string | null;
  attachments: Array<{ key: string; url: string | null }>;
  system_code: string | null;
  created_at: string;
  deleted: boolean;
  /** This message is the subject of an open report. */
  reported: boolean;
}

async function staffCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DomainError) throw e;
    const code = extractPgMessage(e);
    if (/^[a-z][a-z0-9_]{1,63}$/.test(code)) throw new DomainError(code);
    throw e;
  }
}

/** The queue: threads with at least one open report, oldest report first. */
export async function listReportedConversations(tx: Tx, actor: Actor, input: { limit?: number } = {}): Promise<{ items: ReportedConversation[] }> {
  assertCouldAct(actor, 'conversation.read_reported');
  const rows = await staffCall(() =>
    tx.$queryRaw<
      Array<{ conversation_id: string; listing_id: string; listing_title: string; open_reports: number; first_reported_at: Date; last_reported_at: Date; reasons: string[] }>
    >`SELECT * FROM public._moderation_reported_conversations(${input.limit ?? 50})`,
  );
  return {
    items: (await withListingReferences(tx, rows)).map((r) => ({
      ...r,
      first_reported_at: r.first_reported_at.toISOString(),
      last_reported_at: r.last_reported_at.toISOString(),
    })),
  };
}

/** Reads a reported thread, newest first. Audited; refused with `forbidden` once no report is open. */
export async function readReportedConversation(
  tx: Tx,
  actor: Actor,
  input: { conversation_id: string; limit?: number },
  deps: ConversationDeps = defaultConversationDeps,
): Promise<{ conversation_id: string; items: ReportedMessage[] }> {
  const open = await staffCall(() =>
    tx.$queryRaw<Array<{ open: boolean }>>`SELECT public._conversation_has_open_report(${input.conversation_id}::uuid) AS open`,
  );
  assertCan(actor, 'conversation.read_reported', { hasOpenReport: open[0]?.open === true });
  const rows = await staffCall(() =>
    tx.$queryRaw<
      Array<{
        message_id: string;
        seq: bigint;
        sender_id: string | null;
        kind: string;
        body: string | null;
        attachment_keys: string[];
        system_code: string | null;
        created_at: Date;
        deleted: boolean;
        reported: boolean;
      }>
    >`SELECT * FROM public._moderation_read_conversation(${input.conversation_id}::uuid, ${input.limit ?? 200})`,
  );
  const items = await Promise.all(
    rows.map(async (r) => ({
      id: r.message_id,
      seq: Number(r.seq),
      sender_id: r.sender_id,
      kind: r.kind,
      body: r.body,
      attachments: await Promise.all(
        r.attachment_keys.map(async (key) => ({ key, url: await deps.presignGet(key, MODERATION_PRESIGN_GET_SECONDS) })),
      ),
      system_code: r.system_code,
      created_at: r.created_at.toISOString(),
      deleted: r.deleted,
      reported: r.reported,
    })),
  );
  return { conversation_id: input.conversation_id, items };
}

/** Closes every open report of a thread: `resolved` (acted on) or `dismissed` (nothing wrong). The thread leaves the queue and is no longer readable. */
export async function resolveReportedConversation(
  tx: Tx,
  actor: Actor,
  input: { conversation_id: string; outcome: 'resolved' | 'dismissed'; note?: string | null },
): Promise<{ closed: number }> {
  assertCan(actor, 'report.resolve');
  const rows = await staffCall(() =>
    tx.$queryRaw<Array<{ n: number }>>`
      SELECT public._resolve_conversation_reports(${input.conversation_id}::uuid, ${input.outcome}, ${input.note ?? null}) AS n`,
  );
  return { closed: rows[0]?.n ?? 0 };
}
