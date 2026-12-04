'use server';

/**
 * `engagement` — Server Action wrappers (S5.1: the moderator's window onto a reported thread).
 *
 * The seeker's and lister's side of chat is the REST contracts (`engagement.*`, used by the Expo app) and, from S5.6, the portal's inbox.
 * A moderator has no REST endpoint on purpose: only the admin console reads a reported thread. Each action runs the service as the signed-in
 * staff member (`runAsSessionActor`) and the service asks the matrix (`conversation.read_reported` on the open-report fact, `report.resolve`);
 * the SQL function behind a read repeats the check and writes the audit row.
 *
 * A refusal is `FORBIDDEN` (matrix), or `CONFLICT` with the bare code in `message` (`forbidden` once no report is open, `not_found`).
 */

import { revalidatePath } from 'next/cache';

import { runAsSessionActor } from '../../session-actor';
import { listReportedConversations, readReportedConversation, resolveReportedConversation } from './moderation';

const refresh = () => revalidatePath('/admin/moderation/reports');

export async function listReportedConversationsAction(input: { limit?: number } = {}) {
  return runAsSessionActor('listReportedConversations', (tx, actor) => listReportedConversations(tx, actor, input));
}

export async function readReportedConversationAction(input: { conversation_id: string; limit?: number }) {
  return runAsSessionActor('readReportedConversation', (tx, actor) => readReportedConversation(tx, actor, input));
}

export async function resolveReportedConversationAction(input: { conversation_id: string; outcome: 'resolved' | 'dismissed'; note?: string | null }) {
  const result = await runAsSessionActor('resolveReportedConversation', (tx, actor) => resolveReportedConversation(tx, actor, input));
  if (!result.error) refresh();
  return result;
}
